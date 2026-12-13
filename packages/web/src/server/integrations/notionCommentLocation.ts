export const NOTION_COMMENT_LOCATION = String.raw`
function locationId(value) {
  return typeof value === "string" && /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(value) ? notionId(value, "location") : null;
}

function selectedText(markdown, page, block, discussion, blockText) {
  const url = "discussion://" + page + "/" + block + "/" + discussion;
  if (!markdown.includes(url)) return null;
  const lines = markdown.split("\n", 2001);
  if (lines.length > 2000) return null;
  let found = null;
  let fence = null;
  let uncertainParagraph = false;
  let inEquation = false;
  let literalEnd = null;
  for (const line of lines) {
    if (literalEnd !== null) {
      if (line.toLowerCase().includes(literalEnd)) {
        if (line.trim().toLowerCase() !== literalEnd) return null;
        literalEnd = null;
      }
      continue;
    }
    if (inEquation) {
      if (line.trim() === "$$") inEquation = false;
      continue;
    }
    const marker = /^\s*(\x60{3,}|~{3,})(.*)$/.exec(line);
    if (fence !== null) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }
    if (line.trim() === "$$") { inEquation = true; continue; }
    for (const tag of line.matchAll(/<!--|-->|<\/?(?:pre|code|mention|equation)\b[^>]*>/gi)) {
      const value = tag[0].toLowerCase();
      if (literalEnd !== null) {
        if (value === literalEnd) literalEnd = null;
      } else if (value === "<!--") literalEnd = "-->";
      else if (value.startsWith("<") && !value.startsWith("</") && !value.endsWith("/>")) literalEnd = "</" + /^<(\w+)/.exec(value)[1] + ">";
    }
    if (!line.includes(url)) {
      if (!line.trim()) uncertainParagraph = false;
      else if (/\x60/.test(line)) uncertainParagraph = true;
      continue;
    }
    if (literalEnd !== null || uncertainParagraph || found !== null || line.length > 8192 || /^(?: {4}|\t)/.test(line)) return null;
    const content = line.trimStart().replace(/^(?:#{1,6} |[-*+] (?:\[[ x]\] )?|\d+\. )/, "");
    const stack = [];
    let offset = 0, visible = "", start = -1, end = -1;
    const token = /<\/?(?:b|i|u|s|span)(?: [a-z-]+="[^"<>]*")*>|\*\*|[^<>*\x60\\\[\]&]+/gy;
    for (const match of content.matchAll(token)) {
      offset += match[0].length;
      const value = match[0];
      if (value === "**") {
        if (stack.at(-1)?.name === "**") stack.pop(); else stack.push({ name: "**" });
      } else if (value.startsWith("</")) {
        const top = stack.pop();
        if (!top || value !== "</" + top.name + ">") return null;
        if (top.marked) end = visible.length;
      } else if (value.startsWith("<")) {
        const name = /^<(\w+)/.exec(value)[1];
        const marked = name === "span" && / discussion-urls="([^"]+)"/.exec(value)?.[1].split(",").some((item) => item.trim() === url);
        if (marked) {
          if (start !== -1 && end !== visible.length) return null;
          if (start === -1) start = visible.length;
          end = -1;
        }
        stack.push({ name, marked });
      } else visible += value;
    }
    if (offset !== content.length || stack.length || visible !== blockText || start < 0 || end <= start) return null;
    found = visible.slice(start, end);
  }
  return found;
}

function locationQuote(text) {
  let prefix = "", count = 0;
  for (const char of text) {
    if (++count > 240) return JSON.stringify(prefix + "…");
    prefix += char;
  }
  return JSON.stringify(prefix);
}

async function commentLocation(token, data, comment, pageId) {
  const unknown = "Location unavailable";
  const page = locationId(pageId);
  const discussion = locationId(comment.discussion_id);
  if (!page || !discussion || data?.property_id != null || comment.property_id != null || (data?.discussion_id != null && locationId(data.discussion_id) !== discussion)) return unknown;
  const parent = comment.parent;
  const type = parent?.type ?? (parent?.page_id ? "page_id" : parent?.block_id ? "block_id" : null);
  const attachment = data?.parent ?? (parent && { type: type === "page_id" ? "page" : type === "block_id" ? "block" : null, id: parent[type] });
  const id = locationId(attachment?.id);
  if (!id || (parent && (type !== attachment.type + "_id" || id !== locationId(parent[type])))) return unknown;
  if (attachment.type === "page") return id === page ? "Page discussion" : unknown;
  if (attachment.type !== "block" || id === page) return unknown;
  const where = "Block: https://www.notion.so/" + page.replace(/-/g, "") + "#" + id.replace(/-/g, "");
  const read = async (path) => {
    try { return await api(token, "GET", path, undefined, true); } catch { return null; }
  };
  const block = await read("/blocks/" + id);
  if (locationId(block?.id) !== id || block.archived || block.in_trash) return where;
  if (block.parent?.type === "page_id" && locationId(block.parent.page_id) !== page) return unknown;
  const onPage = block.parent?.type === "page_id" && locationId(block.parent.page_id) === page;
  const text = plainText(block[block.type]?.rich_text);
  if (!text) return where;
  const excerpt = onPage ? where + "\nBlock excerpt: " + locationQuote(text) : where;
  if (block.type === "code") return excerpt;
  const content = await read("/pages/" + page + "/markdown?markdown_version=v2");
  if (locationId(content?.id) !== page || content.truncated !== false || typeof content.markdown !== "string" || content.markdown.length > 100000) return excerpt;
  const selection = selectedText(content.markdown, page, id, discussion, text);
  return selection ? where + "\nSelected text: " + locationQuote(selection) : excerpt;
}
`;
