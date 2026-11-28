import { esc } from './drawing.mjs';

const cdlWords = new Set('circuit board breadboard part wire net junction group at probe port input output sim stimulus assert module end use param meta on off true false'.split(' '));
const firmwareWords = new Set('void int float double const char uint8_t uint32_t long bool true false return if else for while def import from class in range None True False print pinMode digitalWrite digitalRead delay OUTPUT INPUT HIGH LOW'.split(' '));
const cdlWord = /[@&][\w.+-]+|[A-Za-z_][\w-]*(?:\.[\w-]+)?/y;
const firmwareWord = /[A-Za-z_]\w*/y;
const cdlNumber = /-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?(?:meg|[pnuµμmkKMGT])?(?:Ω|ohm|F|H|V|W|A|Hz|s|%)?/iy;
const firmwareNumber = /\d+(?:\.\d+)?/y;

function syntax(text, language) {
  if (text.length > 80000) return null;
  const cdl = language === 'cdl';
  const words = cdl ? cdlWords : firmwareWords;
  const wordPattern = cdl ? cdlWord : firmwareWord;
  const numberPattern = cdl ? cdlNumber : firmwareNumber;
  let last = 0;
  const html = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    let end = index + 1, kind;
    if (char === '#' || (!cdl && text.startsWith('//',index))) {
      const newline = text.indexOf('\n',index);
      end = newline === -1 ? text.length : newline;
      kind = 'comment';
    } else if (!cdl && text.startsWith('/*',index)) {
      const close = text.indexOf('*/',index+2);
      end = close === -1 ? text.length : close+2;
      kind = 'comment';
    } else if (char === '"' || (!cdl && char === "'")) {
      while (end < text.length) {
        if (text[end++] === char) break;
        if (text[end-1] === '\\' && end < text.length) end++;
      }
      kind = 'string';
    } else {
      wordPattern.lastIndex = numberPattern.lastIndex = index;
      const word = wordPattern.exec(text)?.[0];
      if (word) {
        end = index + word.length;
        if (cdl && text[end] === '=') kind = 'prop';
        else if (cdl && /[.@&]/.test(word)) kind = 'endpoint';
        else if (words.has(word)) kind = 'key';
      } else if (numberPattern.test(text)) {
        end = numberPattern.lastIndex;
        kind = 'number';
      }
    }
    if (kind) {
      if (html.length >= 10000) return null;
      html.push(esc(text.slice(last,index)) + `<span class="token-${kind}">${esc(text.slice(index,end))}</span>`);
      last = end;
    }
    index = end;
  }
  return html.join('') + esc(text.slice(last)) + '\n';
}

export function makeEditor(onChange, onApply, getCompletions) {
  const input = document.querySelector('#code-input');
  const highlight = document.querySelector('#code-highlight');
  const numbers = document.querySelector('#line-numbers');
  const find = document.querySelector('#code-find');
  const replacement = document.querySelector('#code-replace');
  const search = document.querySelector('#editor-search');
  let language = 'cdl';
  let index = -1;
  function scroll() {
    numbers.scrollTop = highlight.scrollTop = input.scrollTop;
    highlight.scrollLeft = input.scrollLeft;
  }
  function paint() {
    const text = input.value;
    const markup = syntax(text, language);
    if (markup === null) highlight.textContent = text + '\n';
    else highlight.innerHTML = markup;
    const lines = markup === null ? 0 : text.split('\n').length;
    numbers.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
    scroll();
  }
  function changed() { paint(); onChange(input.value); }
  function insert(value, start = input.selectionStart, end = input.selectionEnd) {
    input.setRangeText(value, start, end, 'end');
    changed();
  }
  function complete() {
    const head = input.value.slice(0, input.selectionStart).split('\n').at(-1);
    const token = head.split(/[^\w@.+-]+/).at(-1);
    const options = getCompletions(language, head).filter(item => item.startsWith(token) && item !== token);
    if (options.length) {
      const first = options[0];
      insert(first, input.selectionStart - token.length);
    }
  }
  input.addEventListener('input', changed);
  input.addEventListener('scroll', scroll);
  input.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); onApply(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); search.hidden = false; find.focus(); }
    if ((event.ctrlKey || event.metaKey) && event.code === 'Space') { event.preventDefault(); complete(); }
    if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); insert('  '); }
  });
  find.addEventListener('input', () => { index = -1; });
  find.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); api.findNext(); } });
  const api = {
    render(text, nextLanguage) {
      if (text === input.value && nextLanguage === language) return;
      language = nextLanguage;
      const start = input.selectionStart;
      const end = input.selectionEnd;
      input.value = text;
      if (document.activeElement === input) input.setSelectionRange(Math.min(text.length,start),Math.min(text.length,end));
      input.setAttribute('aria-label', language === 'cdl' ? 'Circuit code' : 'Firmware code');
      paint();
    },
    search() { search.hidden = !search.hidden; if (!search.hidden) { find.focus(); find.select(); } },
    findNext() {
      if (!find.value) return;
      index = input.value.indexOf(find.value, index + 1);
      if (index < 0) index = input.value.indexOf(find.value);
      if (index < 0) return;
      input.focus();
      input.setSelectionRange(index,index+find.value.length);
      input.scrollTop = Math.max(0, input.value.slice(0,index).split('\n').length * 20 - input.clientHeight / 2);
    },
    replaceAll() {
      if (find.value) insert(input.value.replaceAll(find.value,replacement.value),0,input.value.length);
    },
    focus() { input.focus(); }
  };
  return api;
}
