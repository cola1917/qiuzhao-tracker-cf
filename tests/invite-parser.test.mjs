import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ctx = vm.createContext({ module: { exports: {} }, Date, console });
ctx.globalThis = ctx;
vm.runInContext(readFileSync(new URL('../public/invite-parser.js', import.meta.url), 'utf8'), ctx);
const parse = ctx.parseInterviewInvite;

test('飞书招聘：标准格式（年月日时区链接齐全）', () => {
  const r = parse(`面试形式：视频面试
面试时间：2026-12-08 14:00 (GMT+08:00) 中国标准时间 - 北京
面试链接：https://lightwheel.feishu.cn/hire/short_url/sGGf-yw5fk8（飞书）`);
  assert.equal(r.date, '2026-12-08');
  assert.equal(r.time, '14:00');
  assert.equal(r.link, 'https://lightwheel.feishu.cn/hire/short_url/sGGf-yw5fk8');
  assert.equal(r.format, '视频面试');
  assert.equal(r.tz, 'GMT+08:00');
  assert.equal(r.warnings.length, 0);
});

test('钉钉招聘：时间段 + 视频面试 + 链接', () => {
  const r = parse(`面试时间：2026-12-09 10:00-11:00
面试方式：视频面试
会议链接：https://meeting.dingtalk.com/j/abcDEF123`);
  assert.equal(r.date, '2026-12-09');
  assert.equal(r.time, '10:00');
  assert.equal(r.format, '视频面试');
  assert.equal(r.link, 'https://meeting.dingtalk.com/j/abcDEF123');
});

test('北森：星期几 + 下午时间', () => {
  const r = parse(`面试时间：2026-12-10 星期四 下午2:00
面试地点：线上视频`);
  assert.equal(r.date, '2026-12-10');
  assert.equal(r.time, '14:00');
});

test('Moka：斜杠日期', () => {
  const r = parse('面试时间 2026/12/11 09:30\n面试链接：https://app.mokahr.com/interview/xyz');
  assert.equal(r.date, '2026-12-11');
  assert.equal(r.time, '09:30');
  assert.equal(r.link, 'https://app.mokahr.com/interview/xyz');
});

test('国企/牛客：中文年月日 + 下午点', () => {
  const r = parse('面试通知：2026年12月12日 下午3点，视频面试，腾讯会议 123-456-789');
  assert.equal(r.date, '2026-12-12');
  assert.equal(r.time, '15:00');
  assert.equal(r.format, '视频面试');
});

test('相对日期：明天 / 后天', () => {
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86400000);
  const r = parse('面试时间：明天 上午10:00');
  assert.equal(r.date, `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`);
  assert.equal(r.time, '10:00');
});

test('无年份且明显过期：推断为明年并给出提示', () => {
  const r = parse('面试时间：1月5日 14:00');
  assert.match(r.date, /^\d{4}-01-05$/);
  assert.ok(r.warnings.some(w => w.includes('明年')));
});

test('只有链接：不瞎猜日期，只取链接', () => {
  const r = parse('面试链接：https://example.com/meeting/abc');
  assert.equal(r.link, 'https://example.com/meeting/abc');
  assert.equal(r.date, '');
  assert.equal(r.time, '');
});

test('非北京时区要提示', () => {
  const r = parse('面试时间：2026-12-08 14:00 (GMT+00:00) London');
  assert.equal(r.time, '14:00');
  assert.ok(r.warnings.some(w => w.includes('不是北京时间')));
});

test('脏文本/无关内容：不崩、不瞎填', () => {
  const r = parse('你好，请查收附件。');
  assert.equal(r.date, '');
  assert.equal(r.time, '');
  assert.equal(r.link, '');
});
