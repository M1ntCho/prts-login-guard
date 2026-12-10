import { diffSnapshots, evaluateStatus, extractSnapshot } from "./detector.js";

/**
 * Generates realistic demo characters (1 官服 + 1 B服) and initial snapshots
 * so users can experience all UI states without logging in first.
 */
export function createDemoState(nowSec = Math.floor(Date.now() / 1000)) {
  const characters = [
    {
      uid: "10086001",
      nickName: "阿米娅的博士#001",
      channelMasterId: "1",
      channelName: "官服",
      serverType: "official",
      serverLabel: "官服",
      isOfficial: true,
      isDefault: true,
      gameName: "明日方舟",
    },
    {
      uid: "20088002",
      nickName: "B站摸鱼博士#233",
      channelMasterId: "2",
      channelName: "Bilibili",
      serverType: "bilibili",
      serverLabel: "B服",
      isOfficial: false,
      isDefault: false,
      gameName: "明日方舟",
    },
  ];

  const officialRaw = {
    status: {
      uid: "10086001",
      name: "阿米娅的博士#001",
      level: 120,
      exp: 540200,
      lastOnlineTs: nowSec - 4 * 60, // 4 minutes ago -> ACTIVE
      mainStageProgress: "14-21",
      ap: {
        current: 107,
        max: 135,
        lastApAddTime: nowSec - 120,
        completeRecoveryTime: nowSec + (135 - 107) * 360,
      },
    },
    routine: {
      daily: { current: 100, total: 100 },
      weekly: { current: 850, total: 1000 },
    },
    campaign: {
      reward: { current: 1800, total: 1800 },
    },
    recruit: [
      { state: 2, startTs: nowSec - 3600, finishTs: nowSec + 28800 },
      { state: 1, startTs: 0, finishTs: 0 },
    ],
    building: {
      tradings: [{ chars: [{ charId: "char_102_texas" }, { charId: "char_103_angel" }], stock: [1, 2] }],
      manufactures: [{ chars: [{ charId: "char_285_medic2" }, { charId: "char_290_vigna" }], complete: 4 }],
      dormitories: [{ chars: [{ charId: "char_002_amiya" }] }],
      meeting: { clue: { board: ["1", "2", "3"], own: 5, sharing: false } },
      labor: { value: 140, maxValue: 200, lastUpdateTime: nowSec - 600 },
      training: { trainee: { charId: "char_017_huang" }, trainer: { charId: "char_010_chen" } },
    },
  };

  const biliRaw = {
    status: {
      uid: "20088002",
      name: "B站摸鱼博士#233",
      level: 98,
      exp: 123400,
      lastOnlineTs: nowSec - 42 * 60, // 42 minutes ago -> IDLE
      mainStageProgress: "12-20",
      ap: {
        current: 124,
        max: 135,
        lastApAddTime: nowSec - 180,
        completeRecoveryTime: nowSec + (135 - 124) * 360,
      },
    },
    routine: {
      daily: { current: 60, total: 100 },
      weekly: { current: 400, total: 1000 },
    },
    campaign: {
      reward: { current: 1200, total: 1800 },
    },
    recruit: [{ state: 1, startTs: 0, finishTs: 0 }],
    building: {
      tradings: [{ chars: [{ charId: "char_242_otter" }], stock: [0] }],
      manufactures: [{ chars: [{ charId: "char_126_shotst" }], complete: 2 }],
      dormitories: [{ chars: [] }],
      meeting: { clue: { board: ["1"], own: 2, sharing: false } },
      labor: { value: 190, maxValue: 200, lastUpdateTime: nowSec - 2500 },
      training: { trainee: null, trainer: null },
    },
  };

  const snap1 = extractSnapshot(officialRaw, nowSec);
  const snap2 = extractSnapshot(biliRaw, nowSec);

  const snapshotsByUid = {
    "10086001": snap1,
    "20088002": snap2,
  };

  const lastObservedActivityByUid = {
    "10086001": snap1.lastOnlineTs,
    "20088002": snap2.lastOnlineTs,
  };

  const eventsByUid = {
    "10086001": [
      {
        type: "ap_spent",
        title: "理智消耗 128 → 107",
        detail: "约消耗 21 理智（疑似正在打关或扫荡）",
        confidence: "high",
        detectedAtSec: nowSec - 4 * 60,
      },
      {
        type: "online_ts",
        title: "最后登录时间更新",
        detail: "检测到账号在线同步时间戳前移",
        confidence: "high",
        detectedAtSec: nowSec - 14 * 60,
      },
    ],
    "20088002": [
      {
        type: "building_roster",
        title: "基建排班调整",
        detail: "检测到贸易站/制造站/宿舍/训练室干员入驻变动",
        confidence: "high",
        detectedAtSec: nowSec - 42 * 60,
      },
    ],
  };

  const monitoredSinceByUid = {
    "10086001": nowSec - 14 * 60,
    "20088002": nowSec - 42 * 60,
  };

  const sampleCountByUid = {
    "10086001": 8,
    "20088002": 18,
  };

  const statusByUid = {
    "10086001": evaluateStatus({
      snapshot: snap1,
      lastObservedActivityTs: lastObservedActivityByUid["10086001"],
      monitoredSinceSec: monitoredSinceByUid["10086001"],
      sampleCount: sampleCountByUid["10086001"],
      nowSec,
    }),
    "20088002": evaluateStatus({
      snapshot: snap2,
      lastObservedActivityTs: lastObservedActivityByUid["20088002"],
      monitoredSinceSec: monitoredSinceByUid["20088002"],
      sampleCount: sampleCountByUid["20088002"],
      nowSec,
    }),
  };

  return {
    characters,
    selectedUid: "10086001",
    snapshotsByUid,
    lastObservedActivityByUid,
    monitoredSinceByUid,
    sampleCountByUid,
    eventsByUid,
    statusByUid,
  };
}

/**
 * Applies a simulated action to a demo character snapshot and returns updated snapshot + events.
 */
export function applyDemoSimulation(prevSnapshot, actionType, nowSec = Math.floor(Date.now() / 1000)) {
  const next = structuredClone(prevSnapshot);
  next.fetchedAtSec = nowSec;

  if (actionType === "spend_ap") {
    const spent = Math.min(21, Math.max(6, next.ap.current));
    next.ap.current = Math.max(0, next.ap.current - spent);
    next.ap.lastApAddTime = nowSec;
    next.ap.completeRecoveryTime = nowSec + (next.ap.max - next.ap.current) * 360;
    next.lastOnlineTs = nowSec;
    next.exp += spent * 12;
  } else if (actionType === "building_shift") {
    next.lastOnlineTs = nowSec;
    if (next.building?.dormitories?.length) {
      const first = next.building.dormitories[0];
      if (first.includes("char_003_kalts")) {
        next.building.dormitories[0] = first.filter((c) => c !== "char_003_kalts");
      } else {
        next.building.dormitories[0] = [...first, "char_003_kalts"].sort();
      }
    }
  } else if (actionType === "fast_forward_idle") {
    const idleTs = nowSec - 35 * 60;
    next.lastOnlineTs = idleTs;
    return {
      nextSnapshot: next,
      newEvents: [],
      forcedLastActivityTs: idleTs,
      forcedMonitoredSinceSec: idleTs,
    };
  }

  const newEvents = diffSnapshots(prevSnapshot, next);
  return {
    nextSnapshot: next,
    newEvents,
    forcedLastActivityTs: null,
    forcedMonitoredSinceSec: null,
  };
}
