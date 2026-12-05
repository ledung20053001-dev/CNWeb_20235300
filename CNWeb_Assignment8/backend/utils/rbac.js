const User = require("../models/User");

function missingPermissions(codes, callerPermissions) {
  return [...new Set(codes)].filter((code) => !callerPermissions.has(code));
}

// user đã được populate("roles") trong routes/users.js.
async function isLastSuperAdmin(user) {
  if (user.status !== "active") return false;

  const adminRole = user.roles.find((role) => role.code === "super-admin");
  if (!adminRole) return false;

  const otherAdmin = await User.exists({
    _id: { $ne: user._id },
    status: "active",
    roles: adminRole._id,
  });

  return !otherAdmin;
}

// Xếp tuần tự các thao tác ghi trong cùng một tiến trình Express.
let writeQueue = Promise.resolve();

function serializeWrite(handler) {
  return async (req, res) => {
    const previous = writeQueue;
    let release;

    writeQueue = new Promise((resolve) => {
      release = resolve;
    });

    await previous;
    try {
      return await handler(req, res);
    } finally {
      release();
    }
  };
}

module.exports = { missingPermissions, isLastSuperAdmin, serializeWrite };