/** Find text across Markdown nodes, restricted to visible chat messages. */
export function findChatMatches(root: HTMLElement, query: string): Range[] {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
  const ranges: Range[] = [];
  for (const message of root.querySelectorAll<HTMLElement>('.message.user, .message.assistant')) {
    const walker = root.ownerDocument.createTreeWalker(message, root.ownerDocument.defaultView!.NodeFilter.SHOW_TEXT);
    const nodes: { node: Node; start: number; end: number }[] = [];
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = text.length;
      text += node.textContent ?? '';
      nodes.push({ node, start, end: text.length });
    }
    for (const match of text.matchAll(pattern)) {
      const start = nodes.find(item => item.end > match.index)!;
      const endOffset = match.index + match[0].length;
      const end = nodes.find(item => item.end >= endOffset)!;
      const range = root.ownerDocument.createRange();
      range.setStart(start.node, match.index - start.start);
      range.setEnd(end.node, endOffset - end.start);
      ranges.push(range);
    }
  }
  return ranges;
}
