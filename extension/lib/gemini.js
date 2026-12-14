import {reviewBudget,withDeadline} from './deadline.js';
import {offlineReview} from './offline-review.js';
import {parseAnalysis, turnText} from './analysis.js';
import {reviewEndpoint} from './settings.js';
import {analyzeLocally} from './local.js';

// A single click sends at most one request from the extension. The service owns
// the fixed model, prompt, validation, retry policy and usage limits.
export async function analyze(localOnly, question, answer, signal) {
  const local = reason => ({...offlineReview(question, answer, analyzeLocally(question, answer)), local:true, reason});
  if (localOnly) return local('preference');
  try {
    const turn = turnText(question, answer);
    return await withDeadline(signal,reviewBudget(turn),async requestSignal => {
      const response = await fetch(reviewEndpoint, {
        method:'POST', credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(turn),
        signal:requestSignal
      });
      if (!response.ok) return local(response.status === 429 ? 'limit' : 'service');
      try {
        const review = parseAnalysis(await response.text(),turn);
        if (review.overview) return review;
        // When an older service answers, preserve its findings and label any summary as an excerpt.
        return {...offlineReview(question, answer, review), ...review, extractive:true};
      } catch {
        return local('evidence');
      }
    });
  } catch (error) {
    if (signal.aborted) throw error;
    return local(error.name==='TimeoutError' ? 'timeout' : 'service');
  }
}
