((NS) => {
  "use strict";

  /**
   * Pure Mahjong-like solo game logic (Final Balance Specification).
   * - Initial hand 8 + Wall 12 (Total 20), Max cap 32 wall / 40 total -> -1 per clear down to floor 12 wall / 20 total at Round 20.
   * - Recovery curve (added to remaining wall): +10 / +11 / +13 / +16 / +20 / +25.
   * - Tenho removed; G is guaranteed on Round 25 and has 1/32 chance on Round 26+ (slot 0).
   * - Forming 3 valid melds always permits Tsumo (no 1-han binding block); OSECHINKO Kakan wins immediately.
   */

  const TILE_TYPES = ["C", "D", "E", "P", "F"];
  const ALL_TILE_TYPES = ["C", "D", "E", "P", "F", "G"];
  const BASE_DECK_COUNTS = { C: 16, D: 16, E: 8, P: 8, F: 4 };

  const TILES = {
    C: { type: "C", order: 0 },
    D: { type: "D", order: 1 },
    E: { type: "E", order: 2 },
    P: { type: "P", order: 3 },
    F: { type: "F", order: 4 },
    G: { type: "G", order: -1 }
  };

  const THREE_MELDS = [
    { id: "CHINKO", tiles: ["C", "D", "E"], romaji: "CHINKO", han: 0, size: 3 },
    { id: "CHIMPO", tiles: ["C", "D", "P"], romaji: "CHIMPO", han: 0, size: 3 }
  ];

  const KAN_MELDS = [
    {
      id: "OCHINKO",
      tiles: ["F", "C", "D", "E"],
      romaji: "OCHINKO",
      han: 1,
      size: 4,
      upgrades: [
        { toId: "OCHIMPOKO", requiredTile: "P", insertIdx: 3 },
        { toId: "OSECHINKO", requiredTile: "G", insertIdx: 1 }
      ]
    },
    {
      id: "OCHIMPO",
      tiles: ["F", "C", "D", "P"],
      romaji: "OCHIMPO",
      han: 1,
      size: 4,
      upgrades: [
        { toId: "OCHIMPOKO", requiredTile: "E", insertIdx: 4 }
      ]
    },
    {
      id: "CHINCHIN",
      tiles: ["C", "D", "C", "D"],
      romaji: "CHINCHIN",
      han: 2,
      size: 4,
      upgrades: [
        { toId: "OCHINCHIN", requiredTile: "F", insertIdx: 0 }
      ]
    },
    {
      id: "CHIMPOKO",
      tiles: ["C", "D", "P", "E"],
      romaji: "CHIMPOKO",
      han: 2,
      size: 4,
      upgrades: [
        { toId: "OCHIMPOKO", requiredTile: "F", insertIdx: 0 }
      ]
    },
    {
      id: "POKOCHIN",
      tiles: ["P", "E", "C", "D"],
      romaji: "POKOCHIN",
      han: 3,
      size: 4,
      upgrades: []
    }
  ];

  const KAKAN_MELDS = {
    OCHINCHIN: { id: "OCHINCHIN", fromId: "CHINCHIN", requiredTile: "F", tiles: ["F", "C", "D", "C", "D"], romaji: "OCHINCHIN", han: 4,  size: 5, isSecret: false, isSecretYakuman: false },
    OCHIMPOKO: { id: "OCHIMPOKO", fromId: "CHIMPOKO", requiredTile: "F", tiles: ["F", "C", "D", "P", "E"], romaji: "OCHIMPOKO", han: 4,  size: 5, isSecret: false, isSecretYakuman: false },
    OSECHINKO: { id: "OSECHINKO", fromId: "OCHINKO",  requiredTile: "G", tiles: ["F", "G", "C", "D", "E"], romaji: "OSECHINKO", han: 13, size: 5, isSecret: true,  isSecretYakuman: true }
  };

  const NKO_ALL_IDS = new Set(["CHINKO", "OCHINKO", "OSECHINKO"]);
  const MPO_ALL_IDS = new Set(["CHIMPO", "OCHIMPO"]);

  const MELD_BASE_GROUPS = {
    CHINKO: "CHINKO",
    OCHINKO: "CHINKO",
    OSECHINKO: "CHINKO",
    CHIMPO: "CHIMPO",
    OCHIMPO: "CHIMPO",
    CHINCHIN: "CHINCHIN",
    OCHINCHIN: "CHINCHIN",
    CHIMPOKO: "CHIMPOKO",
    OCHIMPOKO: "CHIMPOKO",
    POKOCHIN: "POKOCHIN"
  };

  const TRIPLE_ALLOWED_GROUPS = new Set(["CHINKO", "CHIMPO"]);

  const INITIAL_HAND_SIZE = 8;
  const INITIAL_WALL_SIZE = 12;
  const BASE_MAX_WALL_SIZE = 32;
  const MIN_MAX_WALL_SIZE = 12;
  const MAX_MELDS = 3;
  const ROUND_BONUS_PER_ROUND = 300;
  const OVERHEAL_POINTS_PER_TILE = 1000;
  const SECRET_START_ROUND = 25;
  const SECRET_TILE_PROB = 1 / 32;
  const OSECHINKO_WALL_BONUS = 25;

  let nextUid = 1;

  function createTile(type, isRinshanTile = false) {
    return { uid: nextUid++, type, isRinshanTile: Boolean(isRinshanTile) };
  }

  function shuffleArray(arr, rng = Math.random) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function countTileTypes(tiles) {
    const counts = { C: 0, D: 0, E: 0, P: 0, F: 0, G: 0 };
    for (const t of tiles) {
      if (!t) continue;
      const key = typeof t === "string" ? t : t.type;
      if (counts[key] !== undefined) counts[key]++;
    }
    return counts;
  }

  function sortHand(hand) {
    return hand.slice().sort((a, b) => {
      const diff = TILES[a.type].order - TILES[b.type].order;
      return diff !== 0 ? diff : a.uid - b.uid;
    });
  }

  function getMeldBaseGroup(meldId) {
    return MELD_BASE_GROUPS[meldId] || meldId;
  }

  function evaluateHanTier(totalHan) {
    if (totalHan >= 13) {
      return { rankName: "YAKUMAN", points: 36000, wallBonus: 25, isYakuman: true };
    }
    if (totalHan >= 11) {
      return { rankName: "SANBAIMAN", points: 24000, wallBonus: 20, isYakuman: false };
    }
    if (totalHan >= 8) {
      return { rankName: "BAIMAN", points: 16000, wallBonus: 16, isYakuman: false };
    }
    if (totalHan >= 6) {
      return { rankName: "HANEMAN", points: 12000, wallBonus: 13, isYakuman: false };
    }
    if (totalHan >= 4) {
      return { rankName: "MANGAN", points: 8000, wallBonus: 11, isYakuman: false };
    }
    return { rankName: "", points: 4000, wallBonus: 10, isYakuman: false };
  }

  function buildShuffledBaseDeck(rng = Math.random) {
    const deck = [];
    for (const t of TILE_TYPES) {
      const count = BASE_DECK_COUNTS[t];
      for (let i = 0; i < count; i++) {
        deck.push(createTile(t));
      }
    }
    return shuffleArray(deck, rng);
  }

  /**
   * Shuffle all 52 tiles, take top 8 as initial hand (0% G for Round 0..24, guaranteed G on Round 25,
   * 1/32 chance on Round 26+ placed at a random slot), and take `wallSize` tiles as the wall.
   */
  function createRoundDeck(wallSize, round = 0, rng = Math.random) {
    let pool = buildShuffledBaseDeck(rng);
    const totalNeeded = INITIAL_HAND_SIZE + wallSize;
    while (pool.length < totalNeeded) {
      pool = pool.concat(buildShuffledBaseDeck(rng));
    }
    const rawHand = pool.slice(0, INITIAL_HAND_SIZE);
    const remainingPool = pool.slice(INITIAL_HAND_SIZE);
    const wall = remainingPool.slice(0, Math.min(wallSize, remainingPool.length));

    if (rawHand.length > 0) {
      const shouldSpawnG = round === SECRET_START_ROUND || (round > SECRET_START_ROUND && rng() < SECRET_TILE_PROB);
      if (shouldSpawnG) {
        const gIdx = Math.floor(rng() * rawHand.length);
        rawHand[gIdx] = createTile("G", false);
      }
    }
    return { hand: sortHand(rawHand), rawHand: rawHand.slice(), wall };
  }

  function pickRandomMainTileType(rng = Math.random) {
    return TILE_TYPES[Math.floor(rng() * TILE_TYPES.length)];
  }

  function drawRandomTileOutsideWall(rng = Math.random) {
    return createTile(pickRandomMainTileType(rng), true);
  }

  /**
   * Unconditionally decrease max wall by 1 per clear down to MIN_MAX_WALL_SIZE (12).
   */
  function computeNextMaxWall(currentMaxWall) {
    return Math.max(MIN_MAX_WALL_SIZE, currentMaxWall - 1);
  }

  /**
   * Unified total-tile recovery from remaining wall:
   * rawNextTotal = remainingWall + recoveryTiles, clamped to nextMaxWall + INITIAL_HAND_SIZE.
   */
  function computeNextTotalTiles(remainingWall, recoveryTiles, nextMaxWall) {
    const nextMaxTotal = nextMaxWall + INITIAL_HAND_SIZE;
    return Math.min(nextMaxTotal, remainingWall + recoveryTiles);
  }

  function computeNextWallCount(remainingWall, recoveryTiles, nextMaxWall) {
    const nextTotal = computeNextTotalTiles(remainingWall, recoveryTiles, nextMaxWall);
    return Math.max(1, nextTotal - INITIAL_HAND_SIZE);
  }

  /**
   * Overflow bonus (+1,000 per tile) when remainingWall + recoveryTiles exceeds next round's total cap.
   */
  function computeOverhealBonus(remainingWall, recoveryTiles, nextMaxWall) {
    const nextMaxTotal = nextMaxWall + INITIAL_HAND_SIZE;
    const overflowTiles = Math.max(0, (remainingWall + recoveryTiles) - nextMaxTotal);
    return {
      overflowTiles,
      overhealPoints: overflowTiles * OVERHEAL_POINTS_PER_TILE
    };
  }

  /**
   * Round bonus (+300 per round, i.e., Honba bonus) added directly to winning round SCORE.
   */
  function computeRoundBonus(round) {
    return Math.max(0, Math.floor(round || 0)) * ROUND_BONUS_PER_ROUND;
  }

  function consumeTilesByType(hand, requiredTypes) {
    const remaining = hand.slice();
    const rinshanFlags = [];
    for (const reqType of requiredTypes) {
      const idx = remaining.findIndex((t) => t && t.type === reqType);
      if (idx === -1) return null;
      rinshanFlags.push(Boolean(remaining[idx].isRinshanTile));
      remaining.splice(idx, 1);
    }
    return { remaining, rinshanFlags };
  }

  function removeTilesByType(hand, requiredTypes) {
    const res = consumeTilesByType(hand, requiredTypes);
    return res ? res.remaining : null;
  }

  function getAvailableKans(hand, confirmedMelds) {
    if (confirmedMelds.length >= MAX_MELDS) return [];
    const handCounts = countTileTypes(hand);
    return KAN_MELDS.filter((kanDef) => {
      const need = countTileTypes(kanDef.tiles);
      return ALL_TILE_TYPES.every((t) => handCounts[t] >= need[t]);
    });
  }

  function getAvailableKakans(hand, confirmedMelds) {
    const handCounts = countTileTypes(hand);
    const seenRoutes = new Set();
    const options = [];
    for (let i = 0; i < confirmedMelds.length; i++) {
      const meld = confirmedMelds[i];
      const baseDef = KAN_MELDS.find((k) => k.id === meld.id);
      const upgrades = Array.isArray(meld.upgrades)
        ? meld.upgrades
        : (baseDef && Array.isArray(baseDef.upgrades) ? baseDef.upgrades : []);
      for (const route of upgrades) {
        const toMeld = KAKAN_MELDS[route.toId];
        if (!toMeld) continue;
        const reqTile = route.requiredTile || toMeld.requiredTile || "F";
        const routeKey = `${meld.id}->${route.toId}`;
        if (seenRoutes.has(routeKey)) continue;
        if (handCounts[reqTile] >= 1) {
          seenRoutes.add(routeKey);
          options.push({
            targetMeldIndex: i,
            fromMeld: meld,
            toMeld,
            requiredTile: reqTile,
            insertIdx: Number.isInteger(route.insertIdx) ? route.insertIdx : (route.toId === "OSECHINKO" ? 1 : 0)
          });
        }
      }
    }
    return options;
  }

  function canDirectOsechinko(hand, confirmedMelds) {
    if (confirmedMelds.length >= MAX_MELDS) return false;
    const handCounts = countTileTypes(hand);
    const need = countTileTypes(KAKAN_MELDS.OSECHINKO.tiles);
    return ALL_TILE_TYPES.every((t) => handCounts[t] >= need[t]);
  }

  function scoreThreeMeldsPartition(handMelds, confirmedMelds, remainingWallCount, isRinshan = false, doraType = null) {
    const allMelds = [...confirmedMelds, ...handMelds];
    let baseHan = 0;
    let doraCount = 0;
    const idCounts = Object.create(null);
    const hasOsechinko = allMelds.some((m) => m.id === "OSECHINKO");

    for (const m of allMelds) {
      baseHan += m.han;
      idCounts[m.id] = (idCounts[m.id] || 0) + 1;
      if (doraType) {
        for (const t of m.tiles) {
          if (t === doraType) doraCount += 1;
        }
      }
    }

    const bonuses = [];
    let nonDoraYakuHan = 0;
    let isTriple = false;
    let tripleBase = "";
    let tripleName = "";
    let tripleCutinText = "";
    let tripleAudioKey = "";

    if (
      allMelds.length === 3 &&
      allMelds[0].size === 3 &&
      allMelds[0].id === allMelds[1].id &&
      allMelds[1].id === allMelds[2].id &&
      TRIPLE_ALLOWED_GROUPS.has(allMelds[0].id)
    ) {
      isTriple = true;
      tripleBase = allMelds[0].id;
      tripleName = `TRIPLE-${tripleBase}`;
      tripleCutinText = `TRIPLE-${tripleBase}`;
      tripleAudioKey = `triple_${tripleBase.toLowerCase()}`;
      const tripleBonusHan = 10 - (allMelds[0].han * 3);
      bonuses.push({
        kind: "triple",
        tripleBase,
        tiles: allMelds[0].tiles.slice(),
        label: tripleCutinText,
        romaji: tripleCutinText,
        han: tripleBonusHan,
        hanText: `${tripleBonusHan} HAN`
      });
      nonDoraYakuHan += tripleBonusHan;
    } else {
      let prefixTiles = null;
      let flushLabel = null;
      if (allMelds.every((m) => NKO_ALL_IDS.has(m.id))) {
        prefixTiles = ["D", "E"];
        flushLabel = "NKO-ALL";
      } else if (allMelds.every((m) => MPO_ALL_IDS.has(m.id))) {
        prefixTiles = ["D", "P"];
        flushLabel = "MPO-ALL";
      }

      if (prefixTiles && flushLabel) {
        bonuses.push({
          kind: "all_flush",
          prefixTiles,
          label: flushLabel,
          romaji: flushLabel,
          han: 2,
          hanText: "2 HAN"
        });
        nonDoraYakuHan += 2;
      }

      // Strict DOUBLE-*: 2 identical meld IDs; coexists with NKO-ALL / MPO-ALL, excluded by TRIPLE-*
      const twinEntry = Object.entries(idCounts).find(([, cnt]) => cnt >= 2);
      if (twinEntry) {
        const twinId = twinEntry[0];
        bonuses.push({
          kind: "double",
          twinId,
          label: `DOUBLE-${twinId}`,
          han: 1,
          hanText: "1 HAN"
        });
        nonDoraYakuHan += 1;
      }
    }

    if (isRinshan) {
      bonuses.push({
        kind: "kan_draw",
        label: "KAN DRAW",
        romaji: "KAN DRAW",
        han: 1,
        hanText: "1 HAN"
      });
      nonDoraYakuHan += 1;
    }

    if (remainingWallCount === 0 && !isRinshan) {
      bonuses.push({
        kind: "last_draw",
        label: "LAST DRAW",
        romaji: "LAST DRAW",
        han: 1,
        hanText: "1 HAN"
      });
      nonDoraYakuHan += 1;
    }

    if (doraCount > 0) {
      bonuses.push({
        kind: "dora",
        label: "DORA",
        doraType,
        doraCount,
        han: doraCount,
        hanText: `${doraCount} HAN`
      });
    }

    const nonDoraHan = baseHan + nonDoraYakuHan;
    const totalHan = nonDoraHan + doraCount;
    const isValidWin = true;
    let rankName;
    let totalPoints;
    let totalWallBonus;
    let isYakuman;

    if (hasOsechinko) {
      bonuses.push({
        kind: "secret_yakuman",
        tiles: ["F", "G", "C", "D", "E"],
        label: "SECRET YAKUMAN",
        romaji: "OSECHINKO",
        han: 0,
        hanText: "YAKUMAN"
      });
      rankName = "YAKUMAN";
      totalPoints = 36000;
      totalWallBonus = OSECHINKO_WALL_BONUS;
      isYakuman = true;
    } else {
      const tier = evaluateHanTier(totalHan);
      rankName = tier.rankName;
      totalPoints = tier.points;
      totalWallBonus = tier.wallBonus;
      isYakuman = tier.isYakuman;
    }

    const isKazoeYakuman = !hasOsechinko && rankName === "YAKUMAN";

    return {
      allMelds,
      bonuses,
      baseHan,
      nonDoraHan,
      isValidWin,
      doraCount,
      totalHan,
      rankName,
      totalPoints,
      totalWallBonus,
      isYakuman,
      isKazoeYakuman,
      hasOsechinko,
      isTriple,
      tripleBase,
      tripleName,
      tripleCutinText,
      tripleAudioKey
    };
  }

  function buildInstantOsechinkoWin(osechinkoMeld) {
    const meld = osechinkoMeld || { ...KAKAN_MELDS.OSECHINKO };
    return {
      allMelds: [meld],
      bonuses: [
        {
          kind: "secret_yakuman",
          tiles: ["F", "G", "C", "D", "E"],
          label: "SECRET YAKUMAN",
          romaji: "OSECHINKO",
          han: 0,
          hanText: "YAKUMAN"
        }
      ],
      baseHan: 13,
      nonDoraHan: 13,
      isValidWin: true,
      doraCount: 0,
      totalHan: 13,
      rankName: "YAKUMAN",
      totalPoints: 36000,
      totalWallBonus: OSECHINKO_WALL_BONUS,
      isYakuman: true,
      isKazoeYakuman: false,
      hasOsechinko: true,
      isSan: false,
      sanName: "",
      sanBase: "",
      sanCutinText: "",
      sanAudioKey: ""
    };
  }

  function findWinEvaluationWithShapeCheck(hand, confirmedMelds, remainingWallCount, isRinshan = false, doraType = null) {
    const cleanHand = hand.filter(Boolean);
    const needed = MAX_MELDS - confirmedMelds.length;
    if (needed < 0 || cleanHand.length !== needed * 3) {
      return { best: null, hasCompletedShape: false };
    }

    const counts = countTileTypes(cleanHand);
    if (counts.G > 0) {
      return { best: null, hasCompletedShape: false };
    }
    const currentMelds = [];
    let best = null;
    let hasCompletedShape = false;

    function canSubtract(cnt, meldDef) {
      const req = countTileTypes(meldDef.tiles);
      for (const t of ALL_TILE_TYPES) {
        if (cnt[t] < req[t]) return false;
      }
      return true;
    }

    function search(startIdx, remainMelds) {
      if (remainMelds === 0) {
        if (ALL_TILE_TYPES.some((t) => counts[t] !== 0)) return;
        hasCompletedShape = true;
        const candidate = scoreThreeMeldsPartition(
          currentMelds,
          confirmedMelds,
          remainingWallCount,
          isRinshan,
          doraType
        );
        if (
          !best ||
          candidate.totalPoints > best.totalPoints ||
          (candidate.totalPoints === best.totalPoints && candidate.totalWallBonus > best.totalWallBonus) ||
          (candidate.totalPoints === best.totalPoints && candidate.totalWallBonus === best.totalWallBonus && candidate.totalHan > best.totalHan)
        ) {
          best = candidate;
        }
        return;
      }

      for (let i = startIdx; i < THREE_MELDS.length; i++) {
        const meldDef = THREE_MELDS[i];
        if (!canSubtract(counts, meldDef)) continue;
        for (const t of meldDef.tiles) counts[t]--;
        currentMelds.push(meldDef);
        search(i, remainMelds - 1);
        currentMelds.pop();
        for (const t of meldDef.tiles) counts[t]++;
      }
    }

    search(0, needed);
    if (best) {
      const rinshanCounts = { C: 0, D: 0, E: 0, P: 0, F: 0, G: 0 };
      for (const tile of cleanHand) {
        if (tile && tile.isRinshanTile && rinshanCounts[tile.type] !== undefined) {
          rinshanCounts[tile.type] += 1;
        }
      }
      const confirmedPart = best.allMelds.slice(0, confirmedMelds.length);
      const closedPart = best.allMelds.slice(confirmedMelds.length).map((m) => ({
        ...m,
        rinshanFlags: new Array(m.tiles.length).fill(false)
      }));
      for (let mIdx = closedPart.length - 1; mIdx >= 0; mIdx--) {
        const meld = closedPart[mIdx];
        for (let i = meld.tiles.length - 1; i >= 0; i--) {
          const t = meld.tiles[i];
          if (rinshanCounts[t] > 0) {
            meld.rinshanFlags[i] = true;
            rinshanCounts[t] -= 1;
          }
        }
      }
      best.allMelds = [...confirmedPart, ...closedPart];
    }
    return { best, hasCompletedShape };
  }

  function findBestWinEvaluation(hand, confirmedMelds, remainingWallCount, isRinshan = false, doraType = null) {
    return findWinEvaluationWithShapeCheck(hand, confirmedMelds, remainingWallCount, isRinshan, doraType).best;
  }

  function isHandTenpai(hand, confirmedMelds, remainingWallCount, doraType = null, isRinshan = false) {
    const cleanHand = hand.filter(Boolean);
    const needed = MAX_MELDS - confirmedMelds.length;
    if (needed <= 0) return false;

    if (cleanHand.length === needed * 3) {
      if (findBestWinEvaluation(cleanHand, confirmedMelds, remainingWallCount, isRinshan, doraType) !== null) {
        return true;
      }
      if (remainingWallCount <= 0) return false;
      const nextWall = Math.max(0, remainingWallCount - 1);
      const triedDiscard = new Set();
      for (let i = 0; i < cleanHand.length; i++) {
        const dType = cleanHand[i].type;
        if (triedDiscard.has(dType)) continue;
        triedDiscard.add(dType);
        const subHand = cleanHand.slice(0, i).concat(cleanHand.slice(i + 1));
        for (const waitType of TILE_TYPES) {
          const cand = [...subHand, { uid: -1, type: waitType }];
          if (findBestWinEvaluation(cand, confirmedMelds, nextWall, false, doraType) !== null) {
            return true;
          }
        }
      }
      return false;
    }

    if (cleanHand.length === needed * 3 - 1) {
      if (remainingWallCount <= 0) return false;
      const nextWall = Math.max(0, remainingWallCount - 1);
      for (const waitType of TILE_TYPES) {
        const cand = [...cleanHand, { uid: -1, type: waitType }];
        if (findBestWinEvaluation(cand, confirmedMelds, nextWall, false, doraType) !== null) {
          return true;
        }
      }
      return false;
    }

    return false;
  }

  /**
   * Return winning tile types if discarding `discardUid` leaves the hand in Tenpai.
   */
  function getWaitingTileTypesAfterDiscard(hand, discardUid, confirmedMelds, remainingWallCount, doraType = null) {
    if (remainingWallCount <= 0) return [];
    const cleanHand = hand.filter(Boolean);
    const idx = cleanHand.findIndex((t) => t.uid === discardUid);
    if (idx === -1) return [];

    const needed = MAX_MELDS - confirmedMelds.length;
    if (needed <= 0) return [];

    const subHand = cleanHand.slice(0, idx).concat(cleanHand.slice(idx + 1));
    if (subHand.length !== needed * 3 - 1) return [];

    const nextWall = Math.max(0, remainingWallCount - 1);
    const waits = [];
    for (const waitType of TILE_TYPES) {
      const cand = [...subHand, { uid: -1, type: waitType }];
      if (findBestWinEvaluation(cand, confirmedMelds, nextWall, false, doraType) !== null) {
        waits.push(waitType);
      }
    }
    return waits;
  }

  const LogicAPI = {
    TILE_TYPES,
    ALL_TILE_TYPES,
    BASE_DECK_COUNTS,
    TILES,
    THREE_MELDS,
    KAN_MELDS,
    KAKAN_MELDS,
    NKO_ALL_IDS,
    MPO_ALL_IDS,
    MELD_BASE_GROUPS,
    TRIPLE_ALLOWED_GROUPS,
    INITIAL_HAND_SIZE,
    INITIAL_WALL_SIZE,
    BASE_MAX_WALL_SIZE,
    MIN_MAX_WALL_SIZE,
    MAX_MELDS,
    ROUND_BONUS_PER_ROUND,
    OVERHEAL_POINTS_PER_TILE,
    SECRET_START_ROUND,
    SECRET_TILE_PROB,
    OSECHINKO_WALL_BONUS,
    createTile,
    shuffleArray,
    countTileTypes,
    sortHand,
    getMeldBaseGroup,
    evaluateHanTier,
    buildShuffledBaseDeck,
    createRoundDeck,
    pickRandomMainTileType,
    drawRandomTileOutsideWall,
    computeNextMaxWall,
    computeNextTotalTiles,
    computeNextWallCount,
    computeOverhealBonus,
    computeRoundBonus,
    consumeTilesByType,
    removeTilesByType,
    getAvailableKans,
    getAvailableKakans,
    canDirectOsechinko,
    scoreThreeMeldsPartition,
    buildInstantOsechinkoWin,
    findWinEvaluationWithShapeCheck,
    findBestWinEvaluation,
    isHandTenpai,
    getWaitingTileTypesAfterDiscard
  };

  function registerGlobalLogicDebug(extra = {}) {
    if (typeof window !== "undefined") {
      window.__MAHJONG_LOGIC__ = {
        ...LogicAPI,
        ...extra
      };
    }
  }

  NS.Logic = {
    ...LogicAPI,
    registerGlobalLogicDebug
  };
})(window.NkoMahjong = window.NkoMahjong || {});
