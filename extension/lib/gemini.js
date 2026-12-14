import {fetchReview} from './deadline.js';
import {offlineReview} from './offline-review.js';
import {parseAnalysis, turnText} from './analysis.js';
import {reviewEndpoint} from './settings.js';
import {analyzeLocally} from './local.js';

// A single click sends at most one request from the extension. The service owns
// the fixed model, prompt, validation, retry policy and usage limits.
export async function analyze(localOnly, question, answer, signal) {
  const local = reason => ({...offlineReview(question, answer, analyzeLocally(question, answer)), local:true, reason});
  if (localOnly) return local('preference');
  const turn = turnText(question, answer);
  const {data,reason} = await fetchReview(reviewEndpoint,turn,signal);
  signal.throwIfAborted();
  if (reason) return local(reason);
  try {
    const review = parseAnalysis(JSON.stringify(data),turn);
    if (review.overview) return review;
    // Older services may omit the summary, in which case show an excerpt.
    return {...offlineReview(question, answer, review), ...review, extractive:true};
  } catch {
    return local('evidence');
  }
}
