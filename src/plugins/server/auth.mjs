// ChemFlow Studio v9 - Server auth micro-plugin
// OAuth2-lite (API-key header) check

export function checkAuth(req, res, next) {
  const key = req.headers['x-api-key'];
  if (key && res.locals && res.locals.apiKeys && res.locals.apiKeys.has(key)) {
    return next();
  }
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Unauthorized – provide valid X-API-Key header' }));
}

export function authenticateToken(req, res, next) {
  let token = req.headers['authorization'];
  
  // Try "Bearer <token>" format
  if (token && token.startsWith('Bearer ')) {
    token = token.slice(7, token.length);
  }
  
  if (token) {
    // Validate token - simple check
    if (res.locals.apiTokens && res.locals.apiTokens.has(token)) {
      return next();
    }
  }
  
  res.writeHead(401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Unauthorized – invalid or missing token' }));
}
