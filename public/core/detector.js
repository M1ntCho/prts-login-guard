/**
 * Snapshot extraction, anti-false-positive diffing, and 3-tier anti-kick evaluation engine.
 * Environment-agnostic pure module (works in Node.js tests and MV3 Service Worker).
 */

const AP_RECOVERY_SECONDS = 360; // 1 sanity per 6 minutes
export const OFFLINE_GAP_THRESHOLD_SEC = 10 * 60; // 10 minutes

export function normalizeUnixSeconds(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
}

function sortedCharIds(items) {
  if (!Array.isArray(items)) return [];
  const ids = [];
  for (const item of items) {
    if (typeof item === "string") {
      ids.push(item);
    } else if (item && typeof item.charId === "string") {
      ids.push(item.charId);
    }
  }
  return ids.sort();
}

function summarizeBuilding(building) {
  if (!building || typeof building !== "object") {
    return null;
  }

  const tradings = Array.isArray(building.tradings)
    ? building.tradings.map((t) => ({
        chars: sortedCharIds(t.chars),
        stockCount: Array.isArray(t.stock) ? t.stock.length : Number(t.stockLimit || 0),
      }))
    : [];

  const manufactures = Array.isArray(building.manufactures)
    ? building.manufactures.map((m) => ({
        chars: sortedCharIds(m.chars),
        complete: Number(m.complete ?? 0),
        formulaId: String(m.formulaId ?? ""),
      }))
    : [];

  const dormitories = Array.isArray(building.dormitories)
    ? building.dormitories.map((d) => sortedCharIds(Array.isArray(d) ? d : d?.chars))
    : [];

  const control = sortedCharIds(building.control?.chars);

  const powers = Array.isArray(building.powers)
    ? building.powers.map((p) => sortedCharIds(p?.chars))
    : [];

  const meeting = building.meeting
    ? {
        chars: sortedCharIds(building.meeting.chars),
        board: Array.isArray(building.meeting.clue?.board)
          ? [...building.meeting.clue.board].sort()
          : [],
        own: Number(building.meeting.clue?.own ?? 0),
        sharing: Boolean(building.meeting.clue?.sharing),
      }
    : null;

  const hire = building.hire
    ? {
        chars: sortedCharIds(building.hire.chars),
        refreshCount: Number(building.hire.refreshCount ?? 0),
      }
    : null;

  const labor = building.labor
    ? {
        value: Number(building.labor.value ?? 0),
        maxValue: Number(building.labor.maxValue ?? 0),
        lastUpdateTime: normalizeUnixSeconds(building.labor.lastUpdateTime),
      }
    : null;

  const training = building.training
    ? {
        trainee: building.training.trainee?.charId || "",
        trainer: building.training.trainer?.charId || "",
      }
    : null;

  return {
    control,
    powers,
    tradings,
    manufactures,
    dormitories,
    meeting,
    hire,
    labor,
    training,
  };
}

function summarizeRogue(rogue) {
  const records = rogue?.records;
  if (!Array.isArray(records) || records.length === 0) return "";
  return records
    .map((r) => {
      const bankVal =
        typeof r?.bank === "object" && r.bank !== null
          ? (r.bank.current ?? r.bank.count ?? JSON.stringify(r.bank))
          : (r?.bank ?? "");
      const hasCore =
        r?.topicId !== undefined ||
        bankVal !== "" ||
        r?.relicCnt !== undefined ||
        r?.clear !== undefined ||
        r?.score !== undefined;
      if (!hasCore) {
        return JSON.stringify(r).slice(0, 120);
      }
      return [
        r?.topicId ?? "",
        bankVal,
        r?.relicCnt ?? "",
        r?.clear ?? "",
        r?.score ?? "",
      ].join(":");
    })
    .join("|");
}

function summarizeRecruit(recruit) {
  if (!Array.isArray(recruit)) return [];
  return recruit.map((slot) => ({
    state: Number(slot?.state ?? 0),
    startTs: normalizeUnixSeconds(slot?.startTs),
    finishTs: normalizeUnixSeconds(slot?.finishTs),
  }));
}

/**
 * Extracts a normalized compact snapshot from Skland `/api/v1/game/player/info` `data`.
 * @param {any} rawData
 * @param {number} [fetchedAtSec]
 */
export function extractSnapshot(rawData, fetchedAtSec = Math.floor(Date.now() / 1000)) {
  const status = rawData?.status || {};
  const ap = status.ap || {};
  const routine = rawData?.routine || {};
  const campaign = rawData?.campaign || {};
  const tower = rawData?.tower || {};

  const recruitList = summarizeRecruit(rawData?.recruit);
  const latestRecruitStartTs = recruitList.reduce(
    (maxTs, slot) => (slot.startTs > maxTs ? slot.startTs : maxTs),
    0,
  );

  return {
    fetchedAtSec: normalizeUnixSeconds(fetchedAtSec) || Math.floor(Date.now() / 1000),
    serverCurrentTs: normalizeUnixSeconds(rawData?.currentTs),
    uid: String(status.uid ?? ""),
    nickName: status.name || "",
    level: Number(status.level ?? 0),
    exp: Number(status.exp ?? 0),
    lastOnlineTs: normalizeUnixSeconds(status.lastOnlineTs),
    lastUpdateTime: normalizeUnixSeconds(status.lastUpdateTime),
    latestRecruitStartTs,
    mainStageProgress: status.mainStageProgress || "",
    secretary: status.secretary?.charId || "",
    secretarySkinId: status.secretary?.skinId || "",
    ap: {
      current: Number(ap.current ?? 0),
      max: Number(ap.max ?? 0),
      lastApAddTime: normalizeUnixSeconds(ap.lastApAddTime),
      completeRecoveryTime:
        Number(ap.completeRecoveryTime) === -1
          ? -1
          : normalizeUnixSeconds(ap.completeRecoveryTime),
    },
    routine: {
      dailyCurrent: Number(routine.daily?.current ?? 0),
      dailyTotal: Number(routine.daily?.total ?? 0),
      weeklyCurrent: Number(routine.weekly?.current ?? 0),
      weeklyTotal: Number(routine.weekly?.total ?? 0),
    },
    campaign: {
      rewardCurrent: Number(campaign.reward?.current ?? 0),
      rewardTotal: Number(campaign.reward?.total ?? 0),
    },
    tower: {
      rewardHigherCurrent: Number(tower.reward?.higherItem?.current ?? 0),
      rewardLowerCurrent: Number(tower.reward?.lowerItem?.current ?? 0),
    },
    recruit: recruitList,
    building: summarizeBuilding(rawData?.building),
    rogueFingerprint: summarizeRogue(rawData?.rogue),
  };
}

/**
 * Estimates current sanity considering natural +1/6min recovery since lastApAddTime.
 * @param {ReturnType<typeof extractSnapshot> | null} snapshot
 * @param {number} [nowSec]
 */
export function estimateCurrentAp(snapshot, nowSec = Math.floor(Date.now() / 1000)) {
  if (!snapshot?.ap) return { current: 0, max: 0 };
  const { current, max, lastApAddTime, completeRecoveryTime } = snapshot.ap;
  if (max <= 0) return { current, max };
  if (current >= max || completeRecoveryTime === -1) {
    return { current, max };
  }
  const baseTs = lastApAddTime > 0 ? lastApAddTime : snapshot.fetchedAtSec;
  const elapsed = Math.max(0, nowSec - baseTs);
  const gained = Math.floor(elapsed / AP_RECOVERY_SECONDS);
  return {
    current: Math.min(max, current + gained),
    max,
  };
}

function jsonEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Compares two consecutive snapshots and emits only high-confidence human action events.
 * Suppresses passive time-based changes (natural sanity recovery, passive recruit completion).
 * @param {ReturnType<typeof extractSnapshot>} prev
 * @param {ReturnType<typeof extractSnapshot>} curr
 * @returns {Array<{ type: string, title: string, detail: string, confidence: "high" | "medium", detectedAtSec: number }>}
 */
export function diffSnapshots(prev, curr) {
  if (!prev || !curr) return [];
  const events = [];
  const detectedAtSec = curr.fetchedAtSec || Math.floor(Date.now() / 1000);
  const pollGapSec =
    prev.fetchedAtSec > 0 && detectedAtSec > prev.fetchedAtSec
      ? detectedAtSec - prev.fetchedAtSec
      : 0;
  const isCatchUpGap = pollGapSec > OFFLINE_GAP_THRESHOLD_SEC;

  function pickEventTime(serverTs = 0) {
    if (serverTs > 0 && serverTs <= detectedAtSec + 300) {
      return { detectedAtSec: serverTs, timeUncertain: false, isCatchUp: isCatchUpGap };
    }
    if (!isCatchUpGap) {
      return { detectedAtSec, timeUncertain: false, isCatchUp: false };
    }
    return { detectedAtSec: 0, timeUncertain: true, isCatchUp: true };
  }

  // 1. Last online timestamp advanced
  if (curr.lastOnlineTs > prev.lastOnlineTs && curr.lastOnlineTs > 0) {
    events.push({
      type: "online_ts",
      title: "最后登录时间更新",
      detail: "检测到账号在线同步时间戳前移",
      confidence: "high",
      ...pickEventTime(curr.lastOnlineTs),
    });
  }

  // 2. Sanity (AP) spent or refilled (ignoring natural +1 per 360s recovery)
  const prevAp = prev.ap;
  const currAp = curr.ap;
  const apServerTs =
    prevAp &&
    currAp &&
    currAp.lastApAddTime > 0 &&
    currAp.lastApAddTime !== prevAp.lastApAddTime
      ? currAp.lastApAddTime
      : 0;
  if (prevAp && currAp) {
    const dt = Math.max(
      0,
      (currAp.lastApAddTime || curr.fetchedAtSec) - (prevAp.lastApAddTime || prev.fetchedAtSec),
    );
    const expectedNaturalGain = Math.floor(dt / AP_RECOVERY_SECONDS);
    const expectedAp =
      prevAp.current >= prevAp.max
        ? prevAp.current
        : Math.min(currAp.max || prevAp.max, prevAp.current + expectedNaturalGain);

    const apDeltaFromExpected = currAp.current - expectedAp;
    const recoveryShiftedLater =
      currAp.completeRecoveryTime > 0 &&
      (prevAp.completeRecoveryTime === -1 ||
        currAp.completeRecoveryTime - prevAp.completeRecoveryTime > 60);
    const recoveryShiftedEarlier =
      prevAp.completeRecoveryTime > 0 &&
      currAp.completeRecoveryTime > 0 &&
      prevAp.completeRecoveryTime - currAp.completeRecoveryTime > 90;

    const apDecreased = currAp.current < prevAp.current || apDeltaFromExpected <= -1;
    if (apDecreased || recoveryShiftedLater) {
      const spent = apDecreased ? Math.max(1, expectedAp - currAp.current) : 0;
      events.push({
        type: "ap_spent",
        title:
          expectedAp > currAp.current
            ? `理智消耗 ${expectedAp} → ${currAp.current}`
            : `理智消耗（当前 ${currAp.current}）`,
        detail: spent >= 1 ? `约消耗 ${spent} 理智（疑似正在打关或扫荡）` : "理智回满时间延后（疑似消耗理智）",
        confidence: "high",
        ...pickEventTime(apServerTs),
      });
    } else if (apDeltaFromExpected >= 3 || (recoveryShiftedEarlier && currAp.current > prevAp.current)) {
      const gained = Math.max(1, currAp.current - expectedAp);
      events.push({
        type: "ap_refill",
        title: `理智异常增加 ${expectedAp} → ${currAp.current}`,
        detail: `超出自然恢复约 +${gained}（疑似使用理智药 / 碎石 / 升级）`,
        confidence: "high",
        ...pickEventTime(apServerTs),
      });
    }
  }

  // 3. Daily / weekly routine progress
  if (curr.routine.dailyCurrent > prev.routine.dailyCurrent) {
    events.push({
      type: "routine_daily",
      title: "日常活跃度上升",
      detail: `日常进度 ${prev.routine.dailyCurrent} → ${curr.routine.dailyCurrent}`,
      confidence: "high",
      ...pickEventTime(0),
    });
  }
  if (curr.routine.weeklyCurrent > prev.routine.weeklyCurrent) {
    events.push({
      type: "routine_weekly",
      title: "周常活跃度上升",
      detail: `周常进度 ${prev.routine.weeklyCurrent} → ${curr.routine.weeklyCurrent}`,
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  // 4. Main stage or Doctor EXP/level progression
  if (curr.mainStageProgress && curr.mainStageProgress !== prev.mainStageProgress) {
    events.push({
      type: "stage_progress",
      title: "主线关卡进度推进",
      detail: `${prev.mainStageProgress || "无"} → ${curr.mainStageProgress}`,
      confidence: "high",
      ...pickEventTime(0),
    });
  } else if (curr.level > prev.level || curr.exp > prev.exp) {
    events.push({
      type: "doctor_exp",
      title: "博士经验 / 等级增加",
      detail:
        curr.level > prev.level
          ? `博士等级 Lv.${prev.level} → Lv.${curr.level}`
          : `博士经验 +${curr.exp - prev.exp}（结算了消耗理智的关卡）`,
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  // 5. Campaign (Annihilation) & Tower (保全派驻) reward progression
  if (curr.campaign.rewardCurrent > prev.campaign.rewardCurrent) {
    events.push({
      type: "campaign_progress",
      title: "剿灭作战进度更新",
      detail: `本周合成玉 ${prev.campaign.rewardCurrent} → ${curr.campaign.rewardCurrent}`,
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  if (
    (curr.tower?.rewardHigherCurrent ?? 0) > (prev.tower?.rewardHigherCurrent ?? 0) ||
    (curr.tower?.rewardLowerCurrent ?? 0) > (prev.tower?.rewardLowerCurrent ?? 0)
  ) {
    events.push({
      type: "tower_progress",
      title: "保全派驻进度更新",
      detail: "检测到保全派驻奖励进度增加",
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  // 6. Building / Base human actions
  if (prev.building && curr.building) {
    const buildingServerTs =
      curr.building?.labor?.lastUpdateTime > 0 &&
      curr.building.labor.lastUpdateTime !== (prev.building?.labor?.lastUpdateTime || 0)
        ? curr.building.labor.lastUpdateTime
        : 0;

    const rosterChanged =
      (Array.isArray(prev.building.control) && !jsonEqual(prev.building.control, curr.building.control)) ||
      (Array.isArray(prev.building.powers) && !jsonEqual(prev.building.powers, curr.building.powers)) ||
      (Array.isArray(prev.building.meeting?.chars) &&
        !jsonEqual(prev.building.meeting.chars, curr.building.meeting?.chars)) ||
      (prev.building.hire && curr.building.hire && !jsonEqual(prev.building.hire.chars, curr.building.hire.chars)) ||
      !jsonEqual(
        prev.building.tradings.map((t) => t.chars),
        curr.building.tradings.map((t) => t.chars),
      ) ||
      !jsonEqual(
        prev.building.manufactures.map((m) => m.chars),
        curr.building.manufactures.map((m) => m.chars),
      ) ||
      !jsonEqual(prev.building.dormitories, curr.building.dormitories) ||
      !jsonEqual(prev.building.training, curr.building.training);

    if (rosterChanged) {
      events.push({
        type: "building_roster",
        title: "基建排班调整",
        detail: "检测到控制中枢/发电站/贸易/制造/宿舍/训练室等干员入驻变动",
        confidence: "high",
        ...pickEventTime(buildingServerTs),
      });
    }

    if (
      prev.building.manufactures.length > 0 &&
      curr.building.manufactures.length === prev.building.manufactures.length &&
      !jsonEqual(
        prev.building.manufactures.map((m) => m.formulaId),
        curr.building.manufactures.map((m) => m.formulaId),
      )
    ) {
      events.push({
        type: "building_formula",
        title: "基建产线配方变更",
        detail: "检测到制造站生产配方切换",
        confidence: "high",
        ...pickEventTime(buildingServerTs),
      });
    }

    const prevCompleteSum = prev.building.manufactures.reduce((acc, m) => acc + m.complete, 0);
    const currCompleteSum = curr.building.manufactures.reduce((acc, m) => acc + m.complete, 0);
    const prevStockSum = prev.building.tradings.reduce((acc, t) => acc + t.stockCount, 0);
    const currStockSum = curr.building.tradings.reduce((acc, t) => acc + t.stockCount, 0);

    if (currCompleteSum < prevCompleteSum || currStockSum < prevStockSum) {
      events.push({
        type: "building_collect",
        title: "基建收取产物或交付订单",
        detail: "检测到制造站成品或贸易站订单被收取",
        confidence: "high",
        ...pickEventTime(buildingServerTs),
      });
    }

    if (
      prev.building.hire &&
      curr.building.hire &&
      curr.building.hire.refreshCount !== prev.building.hire.refreshCount
    ) {
      events.push({
        type: "recruit_refresh",
        title: "公招刷新标签",
        detail: `公开招募刷新次数 ${prev.building.hire.refreshCount} → ${curr.building.hire.refreshCount}`,
        confidence: "high",
        ...pickEventTime(0),
      });
    }

    if (
      prev.building.meeting &&
      curr.building.meeting &&
      (!jsonEqual(prev.building.meeting.board, curr.building.meeting.board) ||
        prev.building.meeting.own !== curr.building.meeting.own ||
        prev.building.meeting.sharing !== curr.building.meeting.sharing)
    ) {
      events.push({
        type: "building_meeting",
        title: "会客室线索变动",
        detail: "检测到线索板/线索交流状态发生变化",
        confidence: "medium",
        ...pickEventTime(buildingServerTs),
      });
    }

    let droneTriggered = false;
    if (
      prev.building.labor &&
      curr.building.labor &&
      prev.building.labor.value - curr.building.labor.value >= 5
    ) {
      droneTriggered = true;
      const used = prev.building.labor.value - curr.building.labor.value;
      events.push({
        type: "building_drone",
        title: "基建使用无人机加速",
        detail: `无人机减少 ${used} 点`,
        confidence: "high",
        ...pickEventTime(buildingServerTs),
      });
    }

    if (
      !droneTriggered &&
      prev.building.labor?.lastUpdateTime > 0 &&
      curr.building.labor?.lastUpdateTime > prev.building.labor.lastUpdateTime
    ) {
      events.push({
        type: "building_sync",
        title: "基建状态同步更新",
        detail: "检测到森空岛基建时间戳前移",
        confidence: "medium",
        ...pickEventTime(buildingServerTs),
      });
    }
  }

  // 7. Public Recruitment human actions (start new slot or collect finished slot)
  if (prev.recruit.length > 0 && curr.recruit.length === prev.recruit.length) {
    let recruitAction = false;
    for (let i = 0; i < curr.recruit.length; i += 1) {
      const p = prev.recruit[i];
      const c = curr.recruit[i];
      // New recruitment started
      if (c.startTs > 0 && c.startTs !== p.startTs) {
        recruitAction = true;
        break;
      }
      // Slot collected (went from active/finished state back to idle state 1 or cleared startTs)
      if (p.startTs > 0 && c.startTs === 0) {
        recruitAction = true;
        break;
      }
      // Note: Do NOT trigger when p.state===2 -> c.state===3 merely because finishTs elapsed!
    }
    if (recruitAction) {
      const recruitServerTs =
        curr.latestRecruitStartTs > 0 &&
        curr.latestRecruitStartTs !== (prev.latestRecruitStartTs || 0)
          ? curr.latestRecruitStartTs
          : 0;
      events.push({
        type: "recruit_action",
        title: "公开招募操作",
        detail: "检测到开启或收取了公开招募位",
        confidence: "high",
        ...pickEventTime(recruitServerTs),
      });
    }
  }

  // 8. Secretary / skin change
  if (
    prev.secretary &&
    curr.secretary &&
    (curr.secretary !== prev.secretary || curr.secretarySkinId !== prev.secretarySkinId)
  ) {
    events.push({
      type: "secretary_change",
      title: "更换看板助理 / 时装",
      detail: "检测到游戏内助理干员或立绘时装变动",
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  // 9. Rogue (集成战略) progression
  if (
    prev.rogueFingerprint &&
    curr.rogueFingerprint &&
    curr.rogueFingerprint !== prev.rogueFingerprint
  ) {
    events.push({
      type: "rogue_progress",
      title: "集成战略进度更新",
      detail: "检测到肉鸽收藏品、源石锭或结算记录变化",
      confidence: "high",
      ...pickEventTime(0),
    });
  }

  return events;
}

/**
 * Evaluates 3-tier anti-kick status from snapshot + observed activity timestamp.
 * @param {{
 *   snapshot: ReturnType<typeof extractSnapshot> | null,
 *   lastObservedActivityTs?: number,
 *   nowSec?: number,
 *   activeWindowMin?: number,
 *   cautionWindowMin?: number,
 * }} params
 */
export function evaluateStatus({
  snapshot,
  lastObservedActivityTs = 0,
  monitoredSinceSec = 0,
  sampleCount = 1,
  nowSec = Math.floor(Date.now() / 1000),
  activeWindowMin = 10,
  cautionWindowMin = 30,
}) {
  if (!snapshot) {
    return {
      level: "UNKNOWN",
      badgeText: "?",
      badgeColor: "#64748b",
      label: "尚未采样",
      summary: "等待首次拉取森空岛角色数据",
      advice: "点击右上角刷新按钮，或等待自动轮询完成首次检测。",
      idleMinutes: null,
      monitoredMinutes: 0,
      sampleCount: 0,
      effectiveLastActivityTs: 0,
      estimatedAp: { current: 0, max: 0 },
    };
  }

  const recruitTs =
    snapshot.latestRecruitStartTs && snapshot.latestRecruitStartTs <= nowSec + 300
      ? snapshot.latestRecruitStartTs
      : 0;
  const effectiveLastActivityTs = Math.max(
    snapshot.lastOnlineTs || 0,
    recruitTs,
    normalizeUnixSeconds(lastObservedActivityTs),
  );
  const apInfo = estimateCurrentAp(snapshot, nowSec);
  const monitoredMinutes =
    monitoredSinceSec > 0 ? Math.max(0, Math.floor((nowSec - monitoredSinceSec) / 60)) : 0;

  if (!effectiveLastActivityTs) {
    return {
      level: "UNKNOWN",
      badgeText: "?",
      badgeColor: "#64748b",
      label: "活动时间未知",
      summary: "暂未获取到最后在线时间戳",
      advice: "请先让监控运行一段时间，观察是否有理智或基建变动。",
      idleMinutes: null,
      monitoredMinutes,
      sampleCount,
      effectiveLastActivityTs: 0,
      estimatedAp: apInfo,
    };
  }

  const idleMinutes = Math.max(0, Math.floor((nowSec - effectiveLastActivityTs) / 60));

  if (idleMinutes < activeWindowMin) {
    return {
      level: "ACTIVE",
      badgeText: "忙",
      badgeColor: "#ef4444",
      label: "高风险 · 正在活跃",
      summary: `${idleMinutes} 分钟前刚刚有上线或操作痕迹`,
      advice: "请勿立即登录游戏！对方大概率还在号上打关或操作基建。",
      idleMinutes,
      monitoredMinutes,
      sampleCount,
      effectiveLastActivityTs,
      estimatedAp: apInfo,
    };
  }

  if (idleMinutes < cautionWindowMin) {
    return {
      level: "CAUTION",
      badgeText: "慎",
      badgeColor: "#f59e0b",
      label: "中风险 · 近期有活动",
      summary: `已静置 ${idleMinutes} 分钟（处于 ${cautionWindowMin} 分钟观察期内）`,
      advice: "对方可能正在打长关卡、肉鸽、保全或演习尚未结算，建议先确认再上号。",
      idleMinutes,
      monitoredMinutes,
      sampleCount,
      effectiveLastActivityTs,
      estimatedAp: apInfo,
    };
  }

  // Cold-start protection: if logged in within 3h, require >= 2 samples & >= 3 min continuous monitoring
  if ((sampleCount < 2 || monitoredMinutes < 3) && idleMinutes < 180) {
    return {
      level: "CAUTION",
      badgeText: "观",
      badgeColor: "#f59e0b",
      label: "观察中 · 刚启动监测",
      summary: `森空岛上次登录记录为 ${idleMinutes} 分钟前（已采样 ${sampleCount} 次）`,
      advice:
        "森空岛对消耗理智/打关同步较快（1～3 分钟），纯清基建/公招可能延迟 10～30 分钟。请保持监测 3～5 分钟确认无异动后再上号。",
      idleMinutes,
      monitoredMinutes,
      sampleCount,
      effectiveLastActivityTs,
      estimatedAp: apInfo,
    };
  }

  return {
    level: "IDLE",
    badgeText: "闲",
    badgeColor: "#10b981",
    label: "低风险 · 大概率空闲",
    summary: `距上次登录/活动已过 ${idleMinutes} 分钟（已连续静置监测 ${monitoredMinutes} 分钟）`,
    advice:
      "已超过设定静置阈值且持续监测无变动。注：消耗理智/打关通常 1～3 分钟可感知，纯基建/公招受森空岛缓存影响可能延迟 10～30 分钟，重要情况建议先问一句。",
    idleMinutes,
    monitoredMinutes,
    sampleCount,
    effectiveLastActivityTs,
    estimatedAp: apInfo,
  };
}
