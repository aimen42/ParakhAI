function briefReview(turn,supplemental) {
  if (supplemental || turn.question.length>400 || turn.answer.length>4000) return false;
  const material = turn.question+' '+turn.answer;
  if (/\b(?:diagnos\w*|symptoms?|medic\w*|dosage|pregnan\w*|treatments?|liability|lawsuits?|legal|taxes|invest\w*|mortgages?|retirement|bankruptcy)\b/i.test(material)) return false;
  // Several independent steps or constraints can occur in a short plan.
  const units = turn.answer.split(/\n+|(?<=[.!?])\s+/).filter(s=>s.trim().length>10);
  return units.length<3 || !/\b(?:create|build|design|plan|implement|deploy|publish|install|schedule|recommend|choose|require\w*|decide|allocate|develop|compare|steps?)\b/i.test(material);
}

// The network budget includes the response body and JSON parsing. Use a
// separate timer so even a stalled reader cannot hold up the local fallback.
export function reviewBudget(turn, supplemental) {
  return briefReview(turn,supplemental) ? 4000 : 10000;
}

export async function withDeadline(signal, ms, read) {
  signal.throwIfAborted();
  const controller = new AbortController();
  const combined = AbortSignal.any([signal,controller.signal]);
  let timer, onAbort;
  const limit = new Promise((_, reject) => {
    onAbort = () => reject(combined.reason);
    combined.addEventListener('abort', onAbort, {once:true});
    timer = setTimeout(() => controller.abort(new DOMException('Review timed out','TimeoutError')), ms);
  });
  try {
    return await Promise.race([limit,read(combined)]);
  } finally {
    clearTimeout(timer);
    combined.removeEventListener('abort',onAbort);
  }
}
