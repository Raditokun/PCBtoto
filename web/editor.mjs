import { esc } from './drawing.mjs';

const cdlLex = /#[^\n]*|"(?:[^"\\]|\\.)*"|\b(?:circuit|board|part|wire|at|probe|port|input|output|sim|module|end|use|param|meta)\b|(?:@[A-Z][+-]?\d+|[A-Za-z][\w-]*\.[\w-]+\b)|\b[a-zA-Z]\w*(?==)|-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b|\b(?:on|off|true|false)\b/g;
const firmwareLex = /\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:void|int|float|double|const|char|uint8_t|uint32_t|long|bool|true|false|return|if|else|for|while|def|import|from|class|in|range|None|True|False|print|pinMode|digitalWrite|digitalRead|delay|OUTPUT|INPUT|HIGH|LOW)\b|\b\d+(?:\.\d+)?\b/g;

function syntax(text, language) {
  const regex = language === 'cdl' ? cdlLex : firmwareLex;
  let last = 0;
  let html = '';
  for (const match of text.matchAll(regex)) {
    const word = match[0];
    const after = match.index + word.length;
    const kind = word.startsWith('#') || word.startsWith('//') || word.startsWith('/*') ? 'comment' : /^['"]/.test(word) ? 'string' : /^-?\d/.test(word) ? 'number' : text[after] === '=' ? 'prop' : /[.@]/.test(word) ? 'endpoint' : 'key';
    html += esc(text.slice(last, match.index)) + `<span class="token-${kind}">${esc(word)}</span>`;
    last = after;
  }
  return html + esc(text.slice(last)) + '\n';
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
    highlight.innerHTML = syntax(input.value, language);
    numbers.textContent = Array.from({ length: input.value.split('\n').length }, (_, i) => i + 1).join('\n');
    scroll();
  }
  function changed() { paint(); onChange(input.value); }
  function insert(value, start = input.selectionStart, end = input.selectionEnd) {
    input.setRangeText(value, start, end, 'end');
    changed();
  }
  function complete() {
    const head = input.value.slice(0, input.selectionStart).split('\n').at(-1);
    const token = head.match(/[A-Za-z@][\w@.+-]*$/)?.[0] ?? '';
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
