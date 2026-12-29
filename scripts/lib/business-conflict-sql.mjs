// Historical migrations are repaired by 272. New migrations must not reintroduce
// application-raised serialization failures that PostgREST 14 retries forever.
export function findRetryingBusinessErrors(sql) {
  const source = sql.replace(/'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\//g,
    token => token.startsWith('--') || token.startsWith('/*') ? token.replace(/[^\n]/g, ' ') : token);
  const unsafe = /\bERRCODE\s*=\s*'(?:40001|serialization_failure)'|\bRAISE\s+(?:EXCEPTION\s+)?(?:SQLSTATE\s*'40001'|serialization_failure\b)/gi;
  return [...source.matchAll(unsafe)].map(match => ({
    line: source.slice(0, match.index).split('\n').length,
  }));
}
