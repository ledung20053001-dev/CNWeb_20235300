const express = require("express");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const Role = require("../models/Role");
const { authenticate, requirePermission } = require("../middleware/auth");
const {
  fail, detail, bodyDetails, isObjectId, parsePaging, parseSort,
  searchTerm, escapeRegex, pageMeta, userView, roleSummary,
} = require("../utils/http");
const {
  missingPermissions, isLastSuperAdmin, serializeWrite,
} = require("../utils/rbac");

const router = express.Router();
router.use(authenticate);

const CREATE_FIELDS = ["email", "fullName", "phone", "password", "roleIds"];
const PATCH_FIELDS = ["email", "fullName", "phone", "status"];
const USER_SORT_FIELDS = ["fullName", "email", "createdAt", "lastLoginAt"];
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/;

function withUser(handler) {
  return async (req, res) => {
    const { userId } = req.params;
    const user = isObjectId(userId)
      ? await User.findOne({ _id: userId, status: { $ne: "deleted" } })
        .populate("roles")
      : null;

    if (!user) {
      return fail(res, 404, "USER_NOT_FOUND", "Không tìm thấy người dùng.");
    }

    return handler(req, res, user);
  };
}

function isSelf(req, user) {
  return String(req.user._id) === String(user._id);
}

function profileDetails(body, fields) {
  const details = bodyDetails(body, fields);
  if (!body || typeof body !== "object" || Array.isArray(body)) return details;

  for (const field of ["email", "fullName", "phone"]) {
    if (!Object.hasOwn(body, field)) continue;
    if (field === "phone" && body.phone === null) continue;

    if (typeof body[field] !== "string") {
      details.push(detail(field, "INVALID_TYPE", `${field} phải là chuỗi.`));
    }
  }

  return details;
}

router.get("/", requirePermission("users:read"), async (req, res) => {
  const query = req.query;
  const details = [];
  const { page, limit } = parsePaging(query, details);
  const sort = parseSort(query.sort ?? "-createdAt", USER_SORT_FIELDS, details);
  const q = searchTerm(query.q, details, 2);

  if (query.status !== undefined && !["active", "locked"].includes(query.status)) {
    details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
  }
  if (query.roleId !== undefined && !isObjectId(query.roleId)) {
    details.push(detail("roleId", "INVALID_VALUE", "roleId phải là ObjectId hợp lệ."));
  }
  if (details.length) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  }

  const filter = { status: query.status ?? { $ne: "deleted" } };
  if (query.roleId) filter.roles = query.roleId;

  if (q) {
    const match = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ fullName: match }, { email: match }];
  }

  const [users, totalItems] = await Promise.all([
    User.find(filter)
      .sort({ ...sort, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate("roles"),
    User.countDocuments(filter),
  ]);

  return res.json({ data: users.map(userView), meta: pageMeta(page, limit, totalItems) });
});

router.post("/", requirePermission("users:create"), serializeWrite(async (req, res) => {
  const body = req.body ?? {};
  const details = profileDetails(body, CREATE_FIELDS);

  if (body.password === undefined || body.password === "") {
    details.push(detail("password", "REQUIRED", "Cần nhập mật khẩu."));
  } else if (typeof body.password !== "string" || !PASSWORD_RE.test(body.password)) {
    details.push(detail("password", "WEAK_PASSWORD",
      "Mật khẩu cần ít nhất 8 ký tự, có chữ hoa, chữ số và ký tự đặc biệt."));
  }

  if (Object.hasOwn(body, "roleIds") &&
      (!Array.isArray(body.roleIds) || !body.roleIds.every(isObjectId))) {
    details.push(detail("roleIds", "INVALID_VALUE", "roleIds phải là mảng ObjectId."));
  }

  if (details.length) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  const roleIds = [...new Set((body.roleIds ?? []).map((id) => id.toLowerCase()))];
  let roles;

  if (roleIds.length) {
    if (!req.permissions.has("roles:assign")) {
      return fail(res, 403, "FORBIDDEN", "Cần quyền roles:assign để chọn vai trò.");
    }

    roles = await Role.find({ _id: { $in: roleIds } });

    if (roles.length !== roleIds.length) {
      return fail(res, 400, "ROLE_NOT_FOUND", "Có vai trò trong roleIds không tồn tại.");
    }

    const missing = missingPermissions(roles.flatMap((role) => role.permissions), req.permissions);
    if (missing.length) {
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn thiếu quyền: ${missing.join(", ")}.`);
    }
  } else {
    const member = await Role.findOne({ code: "member" });
    if (!member) {
      throw new Error("Thiếu vai trò member. Cần chạy seed dữ liệu.");
    }
    roles = [member];
  }

  const user = await User.create({
    email: body.email,
    fullName: body.fullName,
    phone: body.phone?.trim() || null,
    passwordHash: await bcrypt.hash(body.password, 10),
    roles: roles.map((role) => role._id),
  });

  await user.populate("roles");
  return res.location(`${req.baseUrl}/${user.id}`).status(201).json(userView(user));
}));

router.get("/:userId", requirePermission("users:read"), withUser((req, res, user) => {
  return res.json(userView(user));
}));

router.patch("/:userId", requirePermission("users:update"), serializeWrite(withUser(
  async (req, res, user) => {
    const body = req.body ?? {};
    const details = profileDetails(body, PATCH_FIELDS);

    if (Object.hasOwn(body, "status") && !["active", "locked"].includes(body.status)) {
      details.push(detail("status", "INVALID_VALUE", "status phải là active hoặc locked."));
    }
    if (details.length) {
      return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
    }

    if (body.status === "locked") {
      if (isSelf(req, user)) {
        return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự khóa tài khoản.");
      }
      if (await isLastSuperAdmin(user)) {
        return fail(res, 409, "LAST_SUPER_ADMIN", "Cần giữ ít nhất một super-admin hoạt động.");
      }
    }

    for (const field of PATCH_FIELDS) {
      if (Object.hasOwn(body, field)) {
        user[field] = field === "phone" ? body.phone?.trim() || null : body[field];
      }
    }

    await user.save();
    return res.json(userView(user));
  }
)));

router.delete("/:userId", requirePermission("users:delete"), serializeWrite(withUser(
  async (req, res, user) => {
    if (isSelf(req, user)) {
      return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự xóa tài khoản.");
    }
    if (await isLastSuperAdmin(user)) {
      return fail(res, 409, "LAST_SUPER_ADMIN", "Cần giữ ít nhất một super-admin hoạt động.");
    }

    user.status = "deleted";
    await user.save();
    return res.status(204).end();
  }
)));

router.get("/:userId/roles", requirePermission("users:read"), withUser((req, res, user) => {
  const data = user.roles.map(roleSummary);
  return res.json({ data, meta: { totalItems: data.length } });
}));

function changeUserRole(remove) {
  return serializeWrite(withUser(async (req, res, user) => {
    const { roleId } = req.params;
    const role = isObjectId(roleId) ? await Role.findById(roleId) : null;

    if (!role) {
      return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
    }

    if (remove && isSelf(req, user)) {
      return fail(res, 403, "SELF_ACTION_FORBIDDEN", "Bạn không thể tự gỡ vai trò.");
    }

    const missing = missingPermissions(role.permissions, req.permissions);
    if (missing.length) {
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn thiếu quyền: ${missing.join(", ")}.`);
    }

    if (remove && role.code === "super-admin" && await isLastSuperAdmin(user)) {
      return fail(res, 409, "LAST_SUPER_ADMIN", "Cần giữ ít nhất một super-admin hoạt động.");
    }

    const update = remove
      ? { $pull: { roles: role._id } }
      : { $addToSet: { roles: role._id } };

    await User.updateOne({ _id: user._id }, update);
    return res.status(204).end();
  }));
}

router.put("/:userId/roles/:roleId", requirePermission("roles:assign"), changeUserRole(false));
router.delete("/:userId/roles/:roleId", requirePermission("roles:assign"), changeUserRole(true));

module.exports = router;