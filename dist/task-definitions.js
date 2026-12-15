// Research-mode task definitions — see the requirements PDF, §3「課題設
// 定に持たせる項目」/ §8「2. まとまりの定義」, and the "クエスト" plan
// (counting → addition → subtraction → multiplication-via-addition).
//
// Zone rects are fractions of the analysis frame (left/top/width/height,
// 0–1), the same convention app.js's own COUNT_ZONE_LEFT/RIGHT already
// use for the red-block addition/subtraction zones — so a "まとまり" here
// is, per the PDF's initial-implementation proposal, a pre-defined board
// region counted independently, not an inferred freeform cluster.
//
// Each zone now carries its own `target` count (not one count shared by
// every zone), which is what lets the same generic success rule —
// "every zone's confirmed count equals its own target" — cover counting
// (1 zone), addition/subtraction (2 zones, different targets each) and
// multiplication-via-addition (N zones, the same target) without any
// per-type branching in research-task-engine.js's confirmPlacement().
//
// `resultText(counts)` is the one place that *does* vary per task: the
// sentence shown to the child once the placement matches. Multiplication
// is deliberately framed as repeated addition first ("2こ+2こ+2こ=6こ"),
// with "×" only ever a small, secondary aside — per the research
// requirements' own §1 "確定事項": multiplication-table/symbol mastery is
// not a goal here, quantity-relationship understanding is.
//
// This is a starter quest, not the production task set — the PDF itself
// lists 学習内容 (task count, order, exact values) as still undecided
// (§8-3). Subtraction here is deliberately simplified to "place the
// remainder in one zone and what was taken away in another" — a live
// "move blocks out of a pile" animation/state (mirroring app.js's own
// subtractLockedStart) is not implemented; the PDF itself lists the
// subtraction procedure as still undecided too (§8-3/§3).
const TASK_DEFINITIONS = [
  {
    id: 'quest-1-counting',
    version: 1,
    type: 'counting',
    instructionText: '青いキューブを 4こ おいてね',
    zones: [
      { id: 'a', label: 'ここに おく', rect: { left: 0.38, top: 0.16, width: 0.24, height: 0.52 }, target: 4 }
    ],
    resultText: () => '4こ あったね！',
    hints: ['ひとつずつ ゆっくり おいてみよう']
  },
  {
    id: 'quest-2-addition',
    version: 1,
    type: 'addition',
    instructionText: '「ひだり」に 2こ、「みぎ」に 3こ おいてね',
    zones: [
      { id: 'a', label: 'ひだり', rect: { left: 0.06, top: 0.16, width: 0.26, height: 0.52 }, target: 2 },
      { id: 'b', label: 'みぎ', rect: { left: 0.40, top: 0.16, width: 0.26, height: 0.52 }, target: 3 }
    ],
    resultText: counts => `${counts[0]}こと${counts[1]}こで、あわせて${counts[0] + counts[1]}こ`,
    hints: ['ひだりのばしょに2こ、みぎのばしょに3こだよ', 'かずが あっているか かぞえてみよう']
  },
  {
    id: 'quest-3-subtraction',
    version: 1,
    type: 'subtraction',
    instructionText: '5こから 2こ とったよ。「のこり」に 3こ、「とった」に 2こ おいてね',
    zones: [
      { id: 'remain', label: 'のこり', rect: { left: 0.06, top: 0.16, width: 0.26, height: 0.52 }, target: 3 },
      { id: 'taken', label: 'とった', rect: { left: 0.40, top: 0.16, width: 0.26, height: 0.52 }, target: 2 }
    ],
    resultText: counts => `5こから${counts[1]}こ とったら、のこりは${counts[0]}こ`,
    hints: ['「のこり」と「とった」のばしょをまちがえないようにしよう', 'あわせて5こになっているか たしかめよう']
  },
  {
    id: 'quest-4-multiplication',
    version: 1,
    type: 'multiplication',
    instructionText: '2こずつの まとまりを 3つ つくろう',
    zones: [
      { id: 'g1', label: 'まとまり①', rect: { left: 0.06, top: 0.16, width: 0.24, height: 0.52 }, target: 2 },
      { id: 'g2', label: 'まとまり②', rect: { left: 0.38, top: 0.16, width: 0.24, height: 0.52 }, target: 2 },
      { id: 'g3', label: 'まとまり③', rect: { left: 0.70, top: 0.16, width: 0.24, height: 0.52 }, target: 2 }
    ],
    resultText: counts => {
      const total = counts.reduce((a, b) => a + b, 0);
      return `${counts.join('こ＋')}こ＝${total}こ（${counts.length}×${counts[0]}と おなじだよ）`;
    },
    hints: ['ひとつの まとまりに 2こ あるか かぞえてみよう', '3つの まとまりが できているか みてみよう']
  },
  {
    id: 'quest-5-multiplication-2',
    version: 1,
    type: 'multiplication',
    instructionText: '3こずつの まとまりを 4つ つくろう',
    zones: [
      { id: 'g1', label: 'まとまり①', rect: { left: 0.04, top: 0.16, width: 0.19, height: 0.52 }, target: 3 },
      { id: 'g2', label: 'まとまり②', rect: { left: 0.27, top: 0.16, width: 0.19, height: 0.52 }, target: 3 },
      { id: 'g3', label: 'まとまり③', rect: { left: 0.50, top: 0.16, width: 0.19, height: 0.52 }, target: 3 },
      { id: 'g4', label: 'まとまり④', rect: { left: 0.73, top: 0.16, width: 0.19, height: 0.52 }, target: 3 }
    ],
    resultText: counts => {
      const total = counts.reduce((a, b) => a + b, 0);
      return `${counts.join('こ＋')}こ＝${total}こ（${counts.length}×${counts[0]}と おなじだよ）`;
    },
    hints: ['ひとつの まとまりに 3こ あるか かぞえてみよう', '4つの まとまりが できているか みてみよう']
  }
];
