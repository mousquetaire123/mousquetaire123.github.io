'use strict';

const { createRequire } = require('node:module');
const YAML = require('yaml');
const hexoRequire = createRequire(require.resolve('hexo/package.json'));
const hexoFront = hexoRequire('hexo-front-matter');
const legacyYaml = hexoRequire('js-yaml');
const { diffArrays } = require('diff');
const { fail } = require('./files.cjs');

const fields = {
  title: 'text', date: 'text', updated: 'text', categories: 'list', tags: 'list',
  description: 'text', excerpt: 'text', cover: 'text', permalink: 'text', layout: 'text',
  sticky: 'boolean', comments: 'boolean', ether_work: 'text', chapter: 'number',
  published: 'boolean', type: 'text', ether_stage: 'text', epigraph: 'text'
};
const normalize = text => text.replace(/\r\n/g, '\n');

function split(text) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const original = text.slice(bom.length);
  const logical = normalize(original);
  const parsed = hexoFront.split(logical);
  const newline = original.match(/\r?\n/)?.[0] || '\n';
  if (parsed.data === undefined) {
    return { bom, leading: '', heading: '', closing: '', body: original, newline, mode: 'none' };
  }
  const lines = original.match(/[^\n]*\n|[^\n]+$/g) || [];
  const start = parsed.prefixSeparator ? 1 : 0;
  const end = start + parsed.data.split('\n').length;
  const separatorNewline = lines[end - 1].match(/\r?\n$/)[0];
  return {
    bom, leading: lines.slice(0, start).join(''),
    heading: lines.slice(start, end).join('').replace(/\r?\n$/, ''),
    closing: lines[end], body: lines.slice(end + 1).join(''), newline, separatorNewline,
    mode: parsed.separator.startsWith(';') ? 'json' : 'yaml'
  };
}

function metadata(heading, mode) {
  if (!heading.trim()) return {};
  try {
    const value = mode === 'json' ? JSON.parse('{' + heading + '}') : legacyYaml.load(hexoFront.escape(normalize(heading)));
    if (value == null) return {};
    if (typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) return value;
  } catch {}
  throw fail('Front Matter 无法解析，请检查原始格式。', 422);
}

function preserveLines(original, next, newline) {
  const logical = normalize(original);
  if (logical === next) return original;
  if (!original.includes('\r\n') || !/(?<!\r)\n/.test(original)) {
    return next.replace(/\n/g, original.match(/\r?\n/)?.[0] || newline);
  }
  const before = original.match(/[^\n]*\n|[^\n]+$/g) || [];
  const after = next.match(/[^\n]*\n|[^\n]+$/g) || [];
  let cursor = 0;
  const edits = diffArrays(before.map(normalize), after, { maxEditLength: 4000 });
  if (!edits) throw fail('混合换行文稿改动过大，请分批保存以保留原有换行。', 422);
  return edits.map(change => {
    if (change.added) return change.value.join('').replace(/\n/g, newline);
    const start = cursor;
    cursor += change.count;
    return change.removed ? '' : before.slice(start, cursor).join('');
  }).join('');
}

function serialize(parts, heading, markdown) {
  const { bom, leading, closing, newline, body } = parts;
  const nextBody = preserveLines(body, markdown, newline);
  if (parts.mode === 'none') {
    if (!heading) return bom + nextBody;
    return bom + '---' + newline + heading.replace(/\n/g, newline) + newline + '---' + newline + nextBody;
  }
  return bom + leading + preserveLines(parts.heading, heading, newline) + parts.separatorNewline + closing +
    (nextBody && !closing.endsWith('\n') ? newline : '') + nextBody;
}

function patchFields(heading, mode, updates) {
  if (mode === 'json') throw fail('JSON 头部请在原始编辑模式中修改。', 422);
  const doc = YAML.parseDocument(heading);
  if (doc.errors.length || (doc.contents && !YAML.isMap(doc.contents))) {
    throw fail('此头部需要在原始 YAML 中修改。', 422);
  }
  const replacements = [];
  const appended = [];
  for (const [key, value] of Object.entries(updates)) {
    if (!Object.hasOwn(fields, key)) throw fail('请在原始 YAML 中编辑自定义字段。');
    const type = fields[key];
    const valid = value === null || (type === 'text' && typeof value === 'string') ||
      (type === 'list' && Array.isArray(value) && value.every(item => typeof item === 'string')) ||
      (type === 'boolean' && typeof value === 'boolean') ||
      (type === 'number' && Number.isFinite(value));
    if (!valid) throw fail('属性的值格式不正确。');
    const rendered = JSON.stringify(value);
    const pair = doc.contents?.items.find(item => item.key?.value === key);
    if (!pair) {
      if (value !== null) appended.push(key + ': ' + rendered);
      continue;
    }
    const lineEnd = heading.indexOf('\n', pair.key.range[1]);
    const bound = lineEnd < 0 ? heading.length : lineEnd;
    const colon = heading.indexOf(':', pair.key.range[1]);
    const node = pair.value;
    if (doc.contents.flow || colon < 0 || colon >= bound || node?.anchor || node?.tag || YAML.isAlias(node)) {
      throw fail(key + ' 使用了特殊 YAML 写法，请在原始 YAML 中修改。', 422);
    }
    const end = Math.max(colon + 1, node?.range?.[1] ?? colon + 1);
    const segment = heading.slice(colon + 1, end);
    if (segment.includes('\n') && /(^|\s)#/.test(segment)) {
      throw fail(key + ' 内含注释，请在原始 YAML 中修改。', 422);
    }
    const next = heading.slice(end);
    const padding = next.startsWith('#') ? ' ' : '';
    replacements.push([colon + 1, end, ' ' + rendered + padding + (segment.endsWith('\n') ? '\n' : '')]);
  }
  for (const [start, end, text] of replacements.sort((a, b) => b[0] - a[0])) {
    heading = heading.slice(0, start) + text + heading.slice(end);
  }
  return appended.length ? [heading, ...appended].filter(Boolean).join('\n') : heading;
}

module.exports = { fields, metadata, normalize, patchFields, serialize, split };
