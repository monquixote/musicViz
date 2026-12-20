/**
 * Lightweight pure-JS XML parser (zero DOM dependency, Node + Browser).
 * Handles XML declarations, comments, CDATA, DOCTYPE, self-closing tags,
 * nested identical tag names, and standard + numeric XML entities.
 */

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(str) {
  if (!str || str.indexOf('&') === -1) return str;
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, ent) => {
    if (ent[0] === '#') {
      const code = ent[1] === 'x' || ent[1] === 'X'
        ? Number.parseInt(ent.slice(2), 16)
        : Number.parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[ent] ?? match;
  });
}

function parseAttributes(raw) {
  const attrs = {};
  const len = raw.length;
  let i = 0;

  while (i < len) {
    // Skip whitespace
    while (i < len && raw.charCodeAt(i) <= 32) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len) {
      const c = raw.charCodeAt(i);
      if (c === 61 || c <= 32) break; // '=' or whitespace
      i++;
    }
    const name = raw.slice(nameStart, i);
    if (!name) break;

    while (i < len && raw.charCodeAt(i) <= 32) i++;
    if (raw[i] !== '=') {
      attrs[name] = '';
      continue;
    }
    i++; // skip '='
    while (i < len && raw.charCodeAt(i) <= 32) i++;

    const quote = raw[i];
    if (quote === '"' || quote === "'") {
      i++;
      const valStart = i;
      while (i < len && raw[i] !== quote) i++;
      attrs[name] = decodeXmlEntities(raw.slice(valStart, i));
      if (i < len) i++; // skip closing quote
    } else {
      const valStart = i;
      while (i < len && raw.charCodeAt(i) > 32) i++;
      attrs[name] = decodeXmlEntities(raw.slice(valStart, i));
    }
  }
  return attrs;
}

/**
 * Parses an XML string into a tree of `{ tag, attrs, children, text }` nodes.
 */
export function parseXml(xmlStr) {
  const len = xmlStr.length;
  const root = { tag: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;

  while (i < len) {
    const lt = xmlStr.indexOf('<', i);
    if (lt === -1) {
      const tail = xmlStr.slice(i);
      if (tail.trim()) {
        stack[stack.length - 1].text += decodeXmlEntities(tail);
      }
      break;
    }

    if (lt > i) {
      const chunk = xmlStr.slice(i, lt);
      if (chunk.trim()) {
        stack[stack.length - 1].text += decodeXmlEntities(chunk);
      }
    }

    // Comments: <!-- ... -->
    if (xmlStr.startsWith('<!--', lt)) {
      const end = xmlStr.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA: <![CDATA[ ... ]]>
    if (xmlStr.startsWith('<![CDATA[', lt)) {
      const end = xmlStr.indexOf(']]>', lt + 9);
      if (end === -1) break;
      stack[stack.length - 1].text += xmlStr.slice(lt + 9, end);
      i = end + 3;
      continue;
    }

    // Processing instruction: <? ... ?>
    if (xmlStr.startsWith('<?', lt)) {
      const end = xmlStr.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    // DOCTYPE / declaration: <! ... >
    if (xmlStr.startsWith('<!', lt)) {
      const end = xmlStr.indexOf('>', lt + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // Closing tag: </tag>
    if (xmlStr[lt + 1] === '/') {
      const gt = xmlStr.indexOf('>', lt + 2);
      if (gt === -1) break;
      const closeTag = xmlStr.slice(lt + 2, gt).trim();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag) {
          stack.length = s;
          break;
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag (quote-aware '>' scan)
    let gt = lt + 1;
    let inQuote = '';
    while (gt < len) {
      const ch = xmlStr[gt];
      if (inQuote) {
        if (ch === inQuote) inQuote = '';
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        break;
      }
      gt++;
    }
    if (gt >= len) break;

    let rawTag = xmlStr.slice(lt + 1, gt);
    const selfClosing = rawTag.endsWith('/');
    if (selfClosing) rawTag = rawTag.slice(0, -1);

    // Split tag name from attributes
    let sp = 0;
    while (sp < rawTag.length && rawTag.charCodeAt(sp) > 32) sp++;
    const tag = rawTag.slice(0, sp);
    const attrStr = sp < rawTag.length ? rawTag.slice(sp) : '';
    const node = {
      tag,
      attrs: attrStr ? parseAttributes(attrStr) : {},
      children: [],
      text: '',
    };

    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = gt + 1;
  }

  return root.children.length === 1 ? root.children[0] : root;
}

export function findChild(node, tag) {
  if (!node || !node.children) return null;
  for (let i = 0; i < node.children.length; i++) {
    if (node.children[i].tag === tag) return node.children[i];
  }
  return null;
}

export function findChildren(node, tag) {
  if (!node || !node.children) return [];
  const out = [];
  for (let i = 0; i < node.children.length; i++) {
    if (node.children[i].tag === tag) out.push(node.children[i]);
  }
  return out;
}

export function walkXml(node, fn, parent = null) {
  if (!node) return;
  fn(node, parent);
  if (!node.children) return;
  for (let i = 0; i < node.children.length; i++) {
    walkXml(node.children[i], fn, node);
  }
}
