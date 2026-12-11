// Small in-memory limiter (per IP). Enough for a single server instance.
function rateLimit({ max, windowMs }) {
  const hits = new Map();
  setInterval(() => hits.clear(), windowMs).unref();

  return (req, res, next) => {
    const count = (hits.get(req.ip) || 0) + 1;
    hits.set(req.ip, count);
    if (count > max) {
      return res.status(429).json({
        success: false,
        message: "Too many attempts. Please wait a few minutes and try again.",
      });
    }
    next();
  };
}

module.exports = rateLimit;
