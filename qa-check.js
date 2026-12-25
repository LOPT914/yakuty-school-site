#!/usr/bin/env node
'use strict';

/*
 * Автономная проверка качества школьного сайта «Якуты (саха)».
 * Запуск: node qa-check.js
 * Сторонние пакеты не требуются.
 */

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const TARGETS = {
  html: path.join(ROOT, 'index.html'),
  css: path.join(ROOT, 'css', 'styles.css'),
  js: path.join(ROOT, 'js', 'main.js'),
};

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);
const IMPLICIT_CLOSE = new Set(['li', 'p', 'dt', 'dd', 'option']);
const EXTERNAL_URL = /^(?:https?:)?\/\//i;

const results = [];
const errors = [];

function add(ok, section, message) {
  results.push({ ok, section, message });
  if (!ok) errors.push(message);
}

function lineScanner(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return index => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (starts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

function parseAttrs(body) {
  const attrs = [];
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const name = m[1].toLowerCase();
    if (name === '/') continue;
    attrs.push({ name, value: m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] || '' });
  }
  return attrs;
}

function attr(token, name) {
  const found = token.attrs.find(a => a.name === name);
  return found ? found.value : null;
}

function hasClass(token, className) {
  const value = attr(token, 'class');
  return Boolean(value && value.split(/\s+/).includes(className));
}

function tokenize(html) {
  const lineAt = lineScanner(html);
  const tokens = [];
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', lt)) {
      const end = html.indexOf(']]>', lt + 9);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      let j = lt + 1;
      while (j < html.length && html[j] !== '>') j++;
      i = Math.min(j + 1, html.length);
      continue;
    }
    if (html[lt + 1] === '/') {
      let j = lt + 2;
      while (j < html.length && html[j] !== '>') j++;
      const raw = html.slice(lt + 2, j).trim();
      const m = raw.match(/^([a-zA-Z][\w:-]*)/);
      tokens.push({
        type: 'close',
        name: m ? m[1].toLowerCase() : '',
        index: lt,
        end: Math.min(j + 1, html.length),
        line: lineAt(lt),
      });
      i = Math.min(j + 1, html.length);
      continue;
    }

    let j = lt + 1;
    let quote = null;
    while (j < html.length) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    const raw = html.slice(lt + 1, j);
    const m = raw.match(/^([a-zA-Z][\w:-]*)/);
    const end = Math.min(j + 1, html.length);
    if (!m) {
      i = end;
      continue;
    }
    let body = raw.slice(m[1].length);
    const selfClosing = /\/\s*$/.test(body);
    if (selfClosing) body = body.replace(/\/\s*$/, '');
    tokens.push({
      type: 'open',
      name: m[1].toLowerCase(),
      attrs: parseAttrs(body),
      selfClosing,
      index: lt,
      end,
      line: lineAt(lt),
    });
    i = end;
  }
  return tokens;
}

/* Привязка открывающих тегов к их закрывающим (для поиска вложенных элементов). */
function attachRanges(tokens) {
  const stack = [];
  for (const token of tokens) {
    if (token.type === 'open') {
      if (VOID_TAGS.has(token.name) || token.selfClosing) {
        token.closeEnd = token.end;
        continue;
      }
      if (IMPLICIT_CLOSE.has(token.name) && stack.length && stack[stack.length - 1].name === token.name) {
        const prev = stack.pop();
        prev.closeEnd = token.index;
      }
      stack.push(token);
    } else if (token.type === 'close' && !VOID_TAGS.has(token.name)) {
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === token.name) {
          const opened = stack.pop();
          opened.closeEnd = token.index;
          for (let n = k; n < stack.length; n++) stack[n].closeEnd = token.index;
          stack.length = k;
          break;
        }
      }
    }
  }
}

function checkNesting(tokens) {
  const stack = [];
  const problems = [];
  for (const token of tokens) {
    if (token.type === 'open') {
      if (VOID_TAGS.has(token.name) || token.selfClosing) continue;
      if (IMPLICIT_CLOSE.has(token.name) && stack.length && stack[stack.length - 1].name === token.name) {
        stack.pop();
      }
      stack.push(token);
    } else if (token.type === 'close') {
      if (VOID_TAGS.has(token.name)) continue;
      let idx = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].name === token.name) { idx = k; break; }
      }
      if (idx === -1) {
        problems.push(`строка ${token.line}: лишний закрывающий тег </${token.name}>`);
      } else {
        for (let k = stack.length - 1; k > idx; k--) {
          problems.push(`строка ${stack[k].line}: тег <${stack[k].name}> не закрыт перед </${token.name}>`);
        }
        stack.length = idx;
      }
    }
  }
  for (const token of stack) {
    problems.push(`строка ${token.line}: тег <${token.name}> не закрыт`);
  }
  return problems;
}

function decodeAnchor(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function formatSize(bytes) {
  return `${bytes.toLocaleString('ru-RU')} байт (${(bytes / 1024).toFixed(1)} КБ)`;
}

function readFileSafe(label, file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) {
      add(false, 'Файлы', `${label}: это не файл — ${path.relative(ROOT, file)}`);
      return null;
    }
    add(true, 'Файлы', `${label}: ${path.relative(ROOT, file)} — ${formatSize(stat.size)}`);
    if (stat.size === 0) add(false, 'Файлы', `${label}: файл пуст — ${path.relative(ROOT, file)}`);
    return fs.readFileSync(file, 'utf8');
  } catch {
    add(false, 'Файлы', `${label}: файл не найден — ${path.relative(ROOT, file)}`);
    return null;
  }
}

/* 1. Ключевые файлы и размеры */
const html = readFileSafe('HTML', TARGETS.html);
const css = readFileSafe('CSS', TARGETS.css);
const js = readFileSafe('JS', TARGETS.js);

if (html !== null) {
  const tokens = tokenize(html);
  attachRanges(tokens);
  const opens = tokens.filter(t => t.type === 'open');
  const closes = tokens.filter(t => t.type === 'close');

  /* 2. Основные элементы документа */
  const htmlTag = opens.find(t => t.name === 'html');
  const lang = htmlTag ? attr(htmlTag, 'lang') : null;
  add(Boolean(lang && /^ru(?:-|$)/i.test(lang.trim())), 'Структура',
    lang ? `Атрибут lang="${lang}" на теге <html>` : 'Не найден тег <html lang="ru">');

  const titleToken = opens.find(t => t.name === 'title');
  const title = titleToken ? html.slice(titleToken.end, (titleToken.closeEnd || titleToken.end)).trim() : '';
  add(Boolean(title), 'Структура', title ? `<title>: «${title}»` : 'Отсутствует или пуст тег <title>');

  const metas = opens.filter(t => t.name === 'meta');
  const metaByName = name => metas.find(t => {
    const value = attr(t, 'name');
    return value && value.trim().toLowerCase() === name;
  });
  const description = metaByName('description');
  add(Boolean(description && attr(description, 'content') && attr(description, 'content').trim()),
    'Структура', description && attr(description, 'content')
      ? 'meta name="description" присутствует'
      : 'Отсутствует или пуст meta name="description"');

  const viewport = metaByName('viewport');
  add(Boolean(viewport && attr(viewport, 'content') && attr(viewport, 'content').trim()),
    'Структура', viewport && attr(viewport, 'content')
      ? 'meta name="viewport" присутствует'
      : 'Отсутствует или пуст meta name="viewport"');

  const h1 = opens.filter(t => t.name === 'h1');
  add(h1.length === 1, 'Структура',
    h1.length === 1 ? `Ровно один <h1> (строка ${h1[0].line})` : `Ожидался один <h1>, найдено: ${h1.length}`);

  add(opens.some(t => t.name === 'body') && closes.some(t => t.name === 'body'),
    'Структура', 'Тег <body> открыт и закрыт');
  add(Boolean(htmlTag) && closes.some(t => t.name === 'html'),
    'Структура', 'Тег <html> открыт и закрыт');

  const nesting = checkNesting(tokens);
  add(nesting.length === 0, 'Структура',
    nesting.length === 0 ? 'Парность тегов в порядке' : `Проблемы с парностью тегов (${nesting.length}): ${nesting.slice(0, 5).join('; ')}`);

  /* 3. Идентификаторы и ссылки */
  const ids = new Map();
  for (const token of opens) {
    const id = attr(token, 'id');
    if (id === null || id === '') continue;
    const key = id.trim();
    if (!key) continue;
    if (!ids.has(key)) ids.set(key, []);
    ids.get(key).push(token.line);
  }
  const duplicates = Array.from(ids.entries()).filter(([, lines]) => lines.length > 1);
  add(duplicates.length === 0, 'Идентификаторы',
    duplicates.length === 0 ? `Дубликатов id нет (всего ${ids.size})` :
      `Дубликаты id: ${duplicates.map(([id, lines]) => `#${id} (строки ${lines.join(', ')})`).join('; ')}`);

  const missingRefs = [];
  for (const token of opens) {
    for (const a of token.attrs) {
      let targets = null;
      let kind = '';
      if (['aria-controls', 'aria-labelledby', 'aria-describedby'].includes(a.name)) {
        targets = a.value.trim().split(/\s+/).filter(Boolean);
        kind = `${a.name}="${a.value}"`;
      } else if (a.name === 'for' && token.name === 'label') {
        targets = [a.value.trim()];
        kind = `for="${a.value}"`;
      } else if (a.name === 'href' && a.value.trim().startsWith('#') && a.value.trim().length > 1) {
        targets = [decodeAnchor(a.value.trim().slice(1))];
        kind = `href="${a.value}"`;
      }
      if (!targets) continue;
      for (const target of targets) {
        if (!ids.has(target)) {
          missingRefs.push(`строка ${token.line}: <${token.name}> ${kind} → id "${target}" не найден`);
        }
      }
    }
  }
  add(missingRefs.length === 0, 'Ссылки и ARIA',
    missingRefs.length === 0 ? 'Все aria-controls / aria-labelledby / for / href="#..." указывают на существующие id' :
      `Битые ссылки на id (${missingRefs.length}): ${missingRefs.slice(0, 8).join('; ')}`);

  /* 4. Локальные ресурсы CSS/JS */
  const localRefs = [];
  const badRefs = [];
  for (const token of opens) {
    const href = attr(token, 'href');
    const src = attr(token, 'src');
    const rel = (attr(token, 'rel') || '').toLowerCase().split(/\s+/);
    if (token.name === 'link' && rel.includes('stylesheet') && href) {
      localRefs.push({ token, value: href, kind: 'CSS' });
    }
    if (token.name === 'script' && src) {
      localRefs.push({ token, value: src, kind: 'JS' });
    }
  }
  for (const ref of localRefs) {
    const value = ref.value.trim();
    if (!value || EXTERNAL_URL.test(value) || /^(?:data:|javascript:)/i.test(value)) continue;
    const clean = value.split(/[?#]/)[0];
    const resolved = path.resolve(ROOT, clean.replace(/^\/+/, ''));
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      badRefs.push(`строка ${ref.token.line}: ${ref.kind} "${value}" не найден`);
    }
  }
  const hasCssRef = localRefs.some(r => r.kind === 'CSS');
  const hasJsRef = localRefs.some(r => r.kind === 'JS');
  add(hasCssRef && hasJsRef && badRefs.length === 0, 'Локальные ресурсы',
    badRefs.length ? `Проблемы с локальными файлами: ${badRefs.join('; ')}` :
      !hasCssRef || !hasJsRef ? 'Не найдена локальная ссылка на CSS и/или JS' :
        `Все локальные CSS/JS-ссылки существуют (${localRefs.length})`);

  /* 5. Офлайн-режим: внешние URL в src/href (кроме разрешённой ссылки автора) */
  const ALLOWED_EXTERNAL = new Set(['https://lopt914.github.io/notion-project/']);
  const externalAttrs = [];
  const allowedExternal = [];
  for (const token of opens) {
    for (const a of token.attrs) {
      if ((a.name === 'src' || a.name === 'href') && EXTERNAL_URL.test(a.value.trim())) {
        const url = a.value.trim();
        if (ALLOWED_EXTERNAL.has(url)) allowedExternal.push(url);
        else externalAttrs.push(`строка ${token.line}: <${token.name}> ${a.name}="${url}"`);
      }
    }
  }
  add(externalAttrs.length === 0, 'Офлайн-режим',
    externalAttrs.length === 0
      ? 'Внешних ресурсов для загрузки нет (шрифты, картинки и библиотеки локальные)'
      : `Найдены внешние URL (${externalAttrs.length}): ${externalAttrs.slice(0, 8).join('; ')}`);
  const uniqueAllowed = Array.from(new Set(allowedExternal));
  add(uniqueAllowed.length > 0, 'Ссылка на сайт автора',
    uniqueAllowed.length ? `Ссылка на сайт автора присутствует: ${uniqueAllowed.join(', ')}` :
      'Не найдена ссылка на сайт автора (https://lopt914.github.io/notion-project/)');

  /* 6. Викторина: соответствие data-answer значениям радио (1..3) */
  const questions = opens.filter(t => hasClass(t, 'question'));
  const quizProblems = [];
  if (questions.length === 0) {
    quizProblems.push('Не найдено ни одного элемента с классом .question');
  }
  for (const q of questions) {
    const answer = attr(q, 'data-answer');
    const inner = tokens.filter(t => t.index >= q.end && t.index < (q.closeEnd || html.length));
    const radios = inner.filter(t => t.type === 'open' && t.name === 'input' &&
      (attr(t, 'type') || '').toLowerCase() === 'radio');
    const names = new Map();
    for (const r of radios) {
      const name = attr(r, 'name') || '';
      if (!names.has(name)) names.set(name, []);
      names.get(name).push(attr(r, 'value') || '');
    }
    const group = Array.from(names.values()).sort((a, b) => b.length - a.length)[0] || [];
    if (answer === null || !/^[1-3]$/.test(answer.trim())) {
      quizProblems.push(`строка ${q.line}: data-answer="${answer}" вне диапазона 1..3`);
    }
    if (group.length === 0) {
      quizProblems.push(`строка ${q.line}: не найдены радиокнопки для вопроса`);
    } else if (answer !== null && !group.includes(answer.trim())) {
      quizProblems.push(`строка ${q.line}: data-answer="${answer}" отсутствует среди значений радио (${group.join(', ')})`);
    }
    const outOfRange = group.filter(v => !/^[1-3]$/.test(v.trim()));
    if (outOfRange.length) {
      quizProblems.push(`строка ${q.line}: значения радио вне диапазона 1..3: ${outOfRange.join(', ')}`);
    }
  }
  add(quizProblems.length === 0, 'Викторина',
    quizProblems.length === 0 ? `Все вопросы (.question: ${questions.length}) имеют корректный data-answer (1..3)` :
      `Проблемы в викторине (${quizProblems.length}): ${quizProblems.slice(0, 8).join('; ')}`);
}

/* 7. Дополнительная проверка CSS на внешние URL */
if (css !== null) {
  const cleanCss = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const extCss = [];
  for (const re of [
    /url\(\s*['"]?((?:https?:)?\/\/[^'")\s]+)/gi,
    /@import\s+['"]((?:https?:)?\/\/[^'"]+)['"]/gi,
  ]) {
    let m;
    while ((m = re.exec(cleanCss)) !== null) extCss.push(m[1]);
  }
  add(extCss.length === 0, 'Офлайн-режим',
    extCss.length === 0 ? 'В CSS нет внешних URL' : `В CSS найдены внешние URL: ${extCss.join(', ')}`);
}

/* Отчёт */
console.log('Проверка качества сайта «Якуты (саха)»');
console.log('Каталог: ' + ROOT);
console.log('='.repeat(60));
for (const section of ['Файлы', 'Структура', 'Идентификаторы', 'Ссылки и ARIA',
  'Локальные ресурсы', 'Офлайн-режим', 'Ссылка на сайт автора', 'Викторина']) {
  const rows = results.filter(r => r.section === section);
  if (!rows.length) continue;
  console.log(`\n[${section}]`);
  for (const row of rows) {
    console.log(`  ${row.ok ? '[OK]' : '[ОШИБКА]'} ${row.message}`);
  }
}
console.log('\n' + '='.repeat(60));
console.log(`Проверок: ${results.length}, ошибок: ${errors.length}`);
if (errors.length) {
  console.log('\nСписок ошибок:');
  errors.forEach((e, i) => console.log(`  ${i + 1}. ${e}`));
  console.log('\nИтог: ПРОВЕРКА НЕ ПРОЙДЕНА');
  process.exit(1);
}
console.log('Итог: ПРОВЕРКА ПРОЙДЕНА');
process.exit(0);
