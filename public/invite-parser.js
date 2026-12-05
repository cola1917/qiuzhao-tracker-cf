// 面试邀约文本解析（纯本地，不上传）。覆盖飞书/钉钉/北森/Moka/牛客等常见格式。
// 返回：{ date:'YYYY-MM-DD', time:'HH:MM', tz:'GMT+8', link:'https://…', format:'视频面试', warnings:[] }
(function (root) {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const validYmd = (y, m, d) => {
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
  };

  function parseInterviewInvite(raw) {
    const text = String(raw == null ? '' : raw).replace(/\r/g, '');
    const out = { date: '', time: '', tz: '', link: '', format: '', warnings: [] };

    // ---- 链接 ----
    const linkMatch = text.match(/https?:\/\/[^\s，。；;、）)】\]>"'》]+/);
    if (linkMatch) {
      out.link = linkMatch[0]
        .replace(/[（(【\[].*$/, '')
        .replace(/[，。；;,、]+$/, '');
    }

    // ---- 面试形式 ----
    const fmt = text.match(/(视频|电话|现场|线下|线上|远程|群面)\s*面试/);
    if (fmt) out.format = fmt[0].replace(/\s/g, '');
    else if (/笔试/.test(text)) out.format = '笔试';
    else {
      const f2 = text.match(/面试(?:形式|方式)[:：]?\s*([^\n\r]{2,10})/);
      if (f2) out.format = f2[1].trim();
    }

    // ---- 时区 ----
    const tz = text.match(/(?:GMT|UTC)\s*([+-]\s*\d{1,2}(?::?\d{2})?)/i);
    if (tz) {
      const sign = tz[0].toUpperCase().startsWith('UTC') ? 'UTC' : 'GMT';
      out.tz = sign + tz[1].replace(/\s/g, '');
    } else if (/北京时间|中国标准时间|Asia\/Shanghai/i.test(text)) {
      out.tz = 'GMT+8';
    }

    // 去掉链接与时区，避免误当时间（如 GMT+08:00 的 08:00）
    let work = linkMatch ? text.replace(linkMatch[0], ' ') : text;
    work = work.replace(/(?:GMT|UTC)\s*[+-]\s*\d{1,2}(?::?\d{2})?/ig, ' ');

    // ---- 日期 ----
    let y = 0, m = 0, d = 0, explicitYear = false;
    const full = work.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/);
    if (full) {
      y = +full[1]; m = +full[2]; d = +full[3]; explicitYear = true;
    } else {
      const md = work.match(/(?:^|[^\d])(\d{1,2})\s*[-月/]\s*(\d{1,2})\s*[日号]?/);
      if (md) { m = +md[1]; d = +md[2]; y = new Date().getFullYear(); }
    }

    // 相对日期（今天/明天/后天）
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (!full) {
      let delta = null;
      if (/今天|今日/.test(work)) delta = 0;
      else if (/明天|明日/.test(work)) delta = 1;
      else if (/后天/.test(work)) delta = 2;
      if (delta !== null) {
        const dt = new Date(today.getTime() + delta * 86400000);
        y = dt.getFullYear(); m = dt.getMonth() + 1; d = dt.getDate(); explicitYear = true;
      }
    }

    if (!explicitYear && m && d) {
      // 只有月日：若明显早于今天半年以上，视为明年
      const guess = new Date(y, m - 1, d);
      if (guess.getTime() < today.getTime() - 150 * 86400000) {
        y += 1;
        out.warnings.push('未写年份，已按明年推断');
      }
    }
    if (y && m && d && validYmd(y, m, d)) out.date = `${y}-${pad(m)}-${pad(d)}`;

    // ---- 时间 ----
    const tm = work.match(/(上午|下午|晚上|中午|早上|凌晨)?\s*(\d{1,2})\s*[:：点时]\s*(\d{1,2})?\s*分?/);
    if (tm) {
      let h = +tm[2];
      const min = tm[3] != null ? +tm[3] : 0;
      const period = tm[1] || '';
      if ((period === '下午' || period === '晚上') && h < 12) h += 12;
      else if (period === '中午' && h < 12) h += 12;
      else if (period === '凌晨' && h === 12) h = 0;
      if (h >= 0 && h < 24 && min >= 0 && min < 60) out.time = `${pad(h)}:${pad(min)}`;
    }

    // 时区提示
    if (out.tz && !/^(GMT|UTC)\+?0?8(:00)?$/.test(out.tz) && !/^GMT\+8$/.test(out.tz)) {
      out.warnings.push(`注意：识别到时区 ${out.tz}，不是北京时间`);
    }
    return out;
  }

  root.parseInterviewInvite = parseInterviewInvite;
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseInterviewInvite };
})(typeof globalThis !== 'undefined' ? globalThis : this);
