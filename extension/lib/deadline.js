function briefReview(turn,supplemental) {
  if (supplemental || turn.question.length>400 || turn.answer.length>4000) return false;
  const material = turn.question+' '+turn.answer;
  if (/\b(?:diagnos\w*|symptoms?|medic\w*|dosage|pregnan\w*|treatments?|liability|lawsuits?|legal|taxes|invest\w*|mortgages?|retirement|bankruptcy)\b/i.test(material)) return false;
  // Several independent steps or constraints can occur in a short plan.
  const units = turn.answer.split(/\n+|(?<=[.!?])\s+/).filter(s=>s.trim().length>10);
  return units.length<3 || !/\b(?:create|build|design|plan|implement|deploy|publish|install|schedule|recommend|choose|require\w*|decide|allocate|develop|compare|steps?)\b/i.test(material);
}

// UI feedback only. Neither threshold cancels the request.
export function progressAfter(turn, supplemental) {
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

// A final safety net if even the gateway stops responding. The service sends
// headers immediately, then JSON whitespace while Gemini prepares its result.
const CONNECTION_GUARD = 100000;
function failure(status) {
  return status===429 ? 'limit' : status===504 ? 'timeout' : 'service';
}

export async function fetchReview(url,body,signal) {
  // MV3 can suspend the service worker after 30s of inactivity. Keep it awake
  // only during an explicit review, including when the user closes the panel.
  const runtime = globalThis.chrome?.runtime;
  const pulse = runtime?.getPlatformInfo && setInterval(() => {
    runtime.getPlatformInfo().catch(()=>{});
  },15000);
  try {
    return await withDeadline(signal,CONNECTION_GUARD,async requestSignal => {
      const response = await fetch(url,{
        method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json',Accept:'application/json; wait=stream'},
        signal:requestSignal,body:JSON.stringify(body)
      });
      if (!response.ok) return {reason:failure(response.status)};
      let data;
      try { data = await response.json(); }
      catch (error) {
        requestSignal.throwIfAborted();
        return {reason:error.name==='SyntaxError' ? 'evidence' : 'service'};
      }
      requestSignal.throwIfAborted();
      if (data?.error) return {reason:failure(data.status)};
      return {data};
    });
  } catch (error) {
    signal.throwIfAborted();
    return {reason:error.name==='TimeoutError' ? 'timeout' : 'service'};
  } finally {
    clearInterval(pulse);
  }
}
