const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");
const { fail, detail, userView } = require("../utils/http");

const router = express.Router();
const accessTokenTtl = Number(process.env.ACCESS_TOKEN_TTL || 3600);

router.post("/auth/tokens", async (req, res) => {
  const { grantType, email, password } = req.body || {};
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const details = [];

  if (grantType !== "password") {
    details.push(detail("grantType", "UNSUPPORTED", 'grantType phải là "password".'));
  }
  if (!normalizedEmail) {
    details.push(detail("email", "REQUIRED", "Thiếu email hợp lệ."));
  }
  if (typeof password !== "string" || password.length === 0) {
    details.push(detail("password", "REQUIRED", "Thiếu mật khẩu."));
  }
  if (details.length) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  const user = await User.findOne({
    email: normalizedEmail,
    status: { $ne: "deleted" },
  }).select("+passwordHash");

  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return fail(res, 401, "INVALID_CREDENTIALS", "Email hoặc mật khẩu không đúng.");
  }

  if (user.status === "locked") {
    return fail(res, 403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa.");
  }

  user.lastLoginAt = new Date();
  await user.save();

  const accessToken = jwt.sign(
    { sub: String(user._id) },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: accessTokenTtl }
  );

  res.set("Cache-Control", "no-store");
  return res.json({ tokenType: "Bearer", accessToken, expiresIn: accessTokenTtl });
});

router.get("/me", authenticate, (req, res) => {
  return res.json({
    ...userView(req.user),
    permissions: [...req.permissions].sort(),
  });
});

module.exports = router;