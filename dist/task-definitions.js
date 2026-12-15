// Research-mode task definitions — see the requirements PDF, §3「課題設
// 定に持たせる項目」/ §8「2. まとまりの定義」. Each task is pure data: no
// task count or numeric value is hardcoded into research-task-engine.js
// itself, matching "数値や課題数をプログラム内へ固定しない".
//
// Zone rects are fractions of the analysis frame (left/top/width/height,
// 0–1), the same convention app.js's own COUNT_ZONE_LEFT/RIGHT already
// use for the red-block addition/subtraction zones — so a "まとまり" here
// is, per the PDF's initial-implementation proposal, a pre-defined board
// region counted independently, not an inferred freeform cluster.
//
// This is a starter set for wiring/verification, not the production task
// set — the PDF itself lists 学習内容 (task count, order, values) as still
// undecided (§8-3).
const TASK_DEFINITIONS = [
  {
    id: 'grouping-3x4',
    version: 1,
    type: 'grouping', // 1つ分の個数 × まとまりの数
    unitCount: 3,      // 1つ分の個数
    groupCount: 4,     // まとまりの数
    instructionText: '3こずつの まとまりを 4つ つくろう',
    // Four equal zones in a row, landscape-first like the rest of the app.
    zones: [
      { id: 'g1', rect: { left: 0.04, top: 0.18, width: 0.19, height: 0.55 } },
      { id: 'g2', rect: { left: 0.27, top: 0.18, width: 0.19, height: 0.55 } },
      { id: 'g3', rect: { left: 0.50, top: 0.18, width: 0.19, height: 0.55 } },
      { id: 'g4', rect: { left: 0.73, top: 0.18, width: 0.19, height: 0.55 } }
    ],
    // A fixed, ordered sequence — the facilitator advances through it, but
    // never improvises content, per "実施者の任意判断だけで支援量が変わら
    // ない運用にする". Automatic trigger conditions (e.g. after N retries)
    // are not implemented yet; see HISTORY/plan notes.
    hints: [
      'ひとつの まとまりに 3こ あるか かぞえてみよう',
      '4つの まとまりが できているか みてみよう'
    ]
  }
];
