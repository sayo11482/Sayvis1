import test from 'node:test'
import assert from 'node:assert/strict'
import { formatMission } from '../src/mission-export.js'

test('plain-text export retains the question, received output and review warnings', () => {
  const text = formatMission({ task: 'پرسش آزمایشی فارسی', status: 'needs_review', model: 'local-model', provider: 'Local',
    warning: 'پاسخ تکراری است', outputWarning: 'پاسخ ممکن است ناتمام باشد',
    steps: [
      { title: 'متخصص', status: 'done', output: 'پاسخ خط اول\nخط دوم', outputLimited: true, repeatedPhrase: true, truncatedPrevious: [1] },
      { title: 'جمع‌بندی', status: 'error', output: '', duplicateOf: 1, model: 'other-model', provider: 'Other' },
    ] })
  assert.ok(text.startsWith('\ufeffSAYVIS'))
  for (const expected of ['پرسش آزمایشی فارسی', 'نیاز به بازبینی', 'پاسخ تکراری است', 'پاسخ ممکن است ناتمام باشد',
    'پاسخ خط اول\nخط دوم', 'local-model · Local', 'other-model · Other', 'به این مرحله نرسیده', 'احتمال تکرار', 'متن مشابه مرحلهٔ 1', '[پاسخی ثبت نشد]']) {
    assert.ok(text.includes(expected), `missing ${expected}`)
  }
})

test('invalid or missing mission cannot be formatted', () => {
  assert.throws(() => formatMission(null), /مأموریت/)
  assert.throws(() => formatMission({ task: 'x' }), /مأموریت/)
})
