/** Group DOM text blocks into LLM-sized, order-preserving batches. */
export function chunkBlocks(blocks, { maxChars = 3000, maxBlocks = 18, groupAware = true } = {}) {
  const batches = [];
  let current = [];
  let chars = 0;
  let currentGroup = null;
  for (const block of blocks) {
    const len = String(block?.text || '').length;
    const group = groupAware && block?.groupId !== undefined && block?.groupId !== null
      ? String(block.groupId) : null;
    // Feed posts are independent contexts. Never mix two posts in one prompt
    // even when they fit under the character limit.
    const groupChanged = current.length > 0 && group !== null && currentGroup !== null && group !== currentGroup;
    if (current.length && (groupChanged || current.length >= maxBlocks || chars + len > maxChars)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    if (!current.length) {
      currentGroup = group;
    } else if (group !== null) {
      // Blocks without groupId keep the batch's original (null) group.
      currentGroup = group;
    }
    current.push(block);
    chars += len;
  }
  if (current.length) batches.push(current);
  return batches;
}
