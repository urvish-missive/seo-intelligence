// frontend/src/features/blog/blogHtml.js
// Markdown → plain HTML for the blog preview and "Copy for WordPress".
// All text is escaped first and only http(s) links are made, so the result is safe to show.

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text) {
  return escape(text)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

const cells = (line) => line.replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));

export function markdownToHtml(markdown) {
  const out = [];
  let block = null; // { type: 'ul' | 'ol' | 'p' | 'table' | 'blockquote', items }
  const flush = () => {
    if (!block) return;
    const { type, items } = block;
    if (type === 'p' || type === 'blockquote') out.push(`<${type}>${items.join(' ')}</${type}>`);
    else if (type === 'table') {
      const [head, ...rows] = items;
      const tr = (r, tag) => `<tr>${r.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
      out.push(`<table><thead>${tr(head, 'th')}</thead><tbody>${rows.map((r) => tr(r, 'td')).join('')}</tbody></table>`);
    } else out.push(`<${type}>${items.map((i) => `<li>${i}</li>`).join('')}</${type}>`);
    block = null;
  };
  const add = (type, item) => {
    if (block?.type !== type) flush();
    block = block || { type, items: [] };
    block.items.push(item);
  };
  const lines = String(markdown || '').split(/\r?\n/).map((l) => l.trim());
  lines.forEach((line, i) => {
    let m;
    if (!line) {
      // A blank line between list items doesn't end the list
      const next = lines.slice(i + 1).find(Boolean) || '';
      if (!((block?.type === 'ul' && /^[-*•]\s/.test(next)) || (block?.type === 'ol' && /^\d+[.)]\s/.test(next)))) flush();
    } else if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flush();
      const level = Math.max(2, m[1].length); // the title is the only H1
      out.push(`<h${level}>${inline(m[2])}</h${level}>`);
    } else if (/^(-{3,}|\*{3,})$/.test(line)) {
      flush();
      out.push('<hr>');
    } else if (line.length > 2 && line.startsWith('|') && line.endsWith('|')) {
      if (!/^[\s:|-]+$/.test(line)) add('table', cells(line));
    } else if ((m = line.match(/^[-*•]\s+(.*)$/))) add('ul', inline(m[1]));
    else if ((m = line.match(/^\d+[.)]\s+(.*)$/))) add('ol', inline(m[1]));
    else if ((m = line.match(/^>\s*(.*)$/))) add('blockquote', inline(m[1]));
    else add('p', inline(line));
  });
  flush();
  return out.join('\n');
}
