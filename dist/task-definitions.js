// Research-mode task definitions — see the requirements PDF, §3「課題設
// 定に持たせる項目」/ §8「2. まとまりの定義」, and the "クエスト" plan
// (counting → addition → subtraction → multiplication-via-addition).
//
// Each quest is a list of `steps`, done one at a time, in order:
//
//   { kind: 'place',  instruction, zones: [...], resultText(counts), hints }
//       Put blue cubes in the named zones. Success = every zone's confirmed
//       count equals that zone's own `target` (the child presses できた, or
//       the facilitator presses 配置を確認 — never inferred automatically).
//
//   { kind: 'answer', instruction, expected, zone, resultText(value), hints }
//       Put the digit card(s) for the answer in `zone` (the right-hand
//       "こたえ" area). Judged automatically once the card reading has been
//       stable for a moment. A wrong card never reveals the right answer.
//
// So an addition quest is: ① place 2 + 3 cubes → ② "2＋3 は いくつ？"
// answer card. Subtraction is three steps (pile of 5 → move 2 away → card for
// what's left) and multiplication is "groups of N" → the addition sentence
// ("2＋2＋2 は いくつ？") as the card question, with "×" only ever a small,
// secondary aside — per the research requirements' own §1 "確定事項":
// multiplication-table/symbol mastery is not a goal, quantity-relationship
// understanding is.
//
// Zone rects are fractions of the analysis frame (left/top/width/height,
// 0–1). The right-hand strip (from ~0.70 rightwards) is kept free of block
// zones in every quest so the answer card always has the same place to go.
//
// This is a starter quest set, not the production one — the PDF itself lists
// 学習内容 (task count, order, exact values) as still undecided (§8-3).
const ANSWER_ZONE_RECT = { left: 0.72, top: 0.16, width: 0.25, height: 0.52 };

function answerZone(rect) {
  return { id: 'answer', label: 'こたえ', rect: rect || ANSWER_ZONE_RECT };
}

const TASK_DEFINITIONS = [
  {
    id: 'quest-1-counting',
    version: 2,
    type: 'counting',
    steps: [
      {
        kind: 'place',
        instruction: '青いキューブを 4こ おいてね',
        zones: [
          { id: 'a', label: 'ここに おく', rect: { left: 0.38, top: 0.16, width: 0.24, height: 0.52 }, target: 4 }
        ],
        resultText: () => '4こ あったね！',
        hints: ['ひとつずつ ゆっくり おいてみよう']
      }
    ]
  },
  {
    id: 'quest-2-addition',
    version: 2,
    type: 'addition',
    steps: [
      {
        kind: 'place',
        instruction: '「ひだり」に 2こ、「みぎ」に 3こ おいてね',
        zones: [
          { id: 'a', label: 'ひだり', rect: { left: 0.06, top: 0.16, width: 0.26, height: 0.52 }, target: 2 },
          { id: 'b', label: 'みぎ', rect: { left: 0.40, top: 0.16, width: 0.26, height: 0.52 }, target: 3 }
        ],
        resultText: counts => `${counts[0]}こと ${counts[1]}こ、おいたね！`,
        hints: ['ひだりのばしょに2こ、みぎのばしょに3こだよ', 'かずが あっているか かぞえてみよう']
      },
      {
        kind: 'answer',
        instruction: '「2 ＋ 3」は いくつかな？\nこたえの すうじカードを 「こたえ」に おいてね',
        expected: 5,
        zone: answerZone(),
        resultText: () => '2こと 3こで、あわせて 5こ！（2 ＋ 3 ＝ 5）',
        hints: ['ひだりと みぎの ブロックを ぜんぶ かぞえてみよう', 'すうじカードは 「こたえ」のばしょに おくよ']
      }
    ]
  },
  {
    id: 'quest-3-subtraction',
    version: 2,
    type: 'subtraction',
    steps: [
      {
        kind: 'place',
        instruction: 'まず 「ぜんぶ」に 5こ おいてね',
        zones: [
          { id: 'all', label: 'ぜんぶ', rect: { left: 0.06, top: 0.16, width: 0.26, height: 0.52 }, target: 5 }
        ],
        resultText: () => '5こ あるね！',
        hints: ['ひとつずつ ゆっくり おいてみよう']
      },
      {
        kind: 'place',
        instruction: '2こを 「とった」に うつしてね',
        zones: [
          { id: 'remain', label: 'のこり', rect: { left: 0.06, top: 0.16, width: 0.26, height: 0.52 }, target: 3 },
          { id: 'taken', label: 'とった', rect: { left: 0.40, top: 0.16, width: 0.26, height: 0.52 }, target: 2 }
        ],
        resultText: counts => `5こから ${counts[1]}こ とったね！`,
        hints: ['「ぜんぶ」から 2こだけ 「とった」に うごかすよ', 'のこりの ブロックは そのままで だいじょうぶ']
      },
      {
        kind: 'answer',
        instruction: '「5 － 2」は いくつかな？\nのこりの かずの すうじカードを 「こたえ」に おいてね',
        expected: 3,
        zone: answerZone(),
        resultText: () => '5こから 2こ とったら、のこりは 3こ！（5 － 2 ＝ 3）',
        hints: ['「のこり」に ブロックが いくつ あるか かぞえてみよう']
      }
    ]
  },
  {
    id: 'quest-4-multiplication',
    version: 2,
    type: 'multiplication',
    steps: [
      {
        kind: 'place',
        instruction: '2こずつの まとまりを 3つ つくろう',
        zones: [
          { id: 'g1', label: 'まとまり①', rect: { left: 0.03, top: 0.16, width: 0.20, height: 0.52 }, target: 2 },
          { id: 'g2', label: 'まとまり②', rect: { left: 0.26, top: 0.16, width: 0.20, height: 0.52 }, target: 2 },
          { id: 'g3', label: 'まとまり③', rect: { left: 0.49, top: 0.16, width: 0.20, height: 0.52 }, target: 2 }
        ],
        resultText: counts => `${counts.join('こ＋')}こ、できたね！`,
        hints: ['ひとつの まとまりに 2こ あるか かぞえてみよう', '3つの まとまりが できているか みてみよう']
      },
      {
        kind: 'answer',
        instruction: '「2 ＋ 2 ＋ 2」は いくつかな？\nこたえの すうじカードを 「こたえ」に おいてね',
        expected: 6,
        zone: answerZone(),
        resultText: () => '2こ＋2こ＋2こ＝6こ！（3×2と おなじだよ）',
        hints: ['3つの まとまりの ブロックを ぜんぶ かぞえてみよう', '2こ、4こ、…と たしていくと わかりやすいよ']
      }
    ]
  },
  {
    id: 'quest-5-multiplication-2',
    version: 2,
    type: 'multiplication',
    steps: [
      {
        kind: 'place',
        instruction: '3こずつの まとまりを 4つ つくろう',
        zones: [
          { id: 'g1', label: 'まとまり①', rect: { left: 0.02, top: 0.16, width: 0.15, height: 0.52 }, target: 3 },
          { id: 'g2', label: 'まとまり②', rect: { left: 0.18, top: 0.16, width: 0.15, height: 0.52 }, target: 3 },
          { id: 'g3', label: 'まとまり③', rect: { left: 0.34, top: 0.16, width: 0.15, height: 0.52 }, target: 3 },
          { id: 'g4', label: 'まとまり④', rect: { left: 0.50, top: 0.16, width: 0.15, height: 0.52 }, target: 3 }
        ],
        resultText: counts => `${counts.join('こ＋')}こ、できたね！`,
        hints: ['ひとつの まとまりに 3こ あるか かぞえてみよう', '4つの まとまりが できているか みてみよう']
      },
      {
        kind: 'answer',
        instruction: '「3 ＋ 3 ＋ 3 ＋ 3」は いくつかな？\nこたえの すうじカードを 「こたえ」に おいてね',
        expected: 12,
        zone: answerZone({ left: 0.69, top: 0.16, width: 0.29, height: 0.52 }),
        resultText: () => '3こ＋3こ＋3こ＋3こ＝12こ！（4×3と おなじだよ）',
        hints: ['3、6、9、…と たしていくと わかりやすいよ', 'こたえは 2けただから、カードを 2まい ならべてね']
      }
    ]
  }
];
