const express = require("express");
const Role = require("../models/Role");
const User = require("../models/User");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const {
  fail, detail, bodyDetails, isObjectId, parsePaging, parseSort,
  searchTerm, escapeRegex, pageMeta, roleView, permissionView,
} = require("../utils/http");
const { missingPermissions, serializeWrite } = require("../utils/rbac");

const router = express.Router();
router.use(authenticate);

function countUsers(roleId) {
  return User.countDocuments({ roles: roleId, status: { $ne: "deleted" } });
}

function withRole(handler) {
  return async (req, res) => {
    const { roleId } = req.params;
    const role = isObjectId(roleId) ? await Role.findById(roleId) : null;

    if (!role) {
      return fail(res, 404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò.");
    }

    return handler(req, res, role);
  };
}

function roleBodyDetails(body, allowed) {
  const details = bodyDetails(body, allowed);
  if (!body || typeof body !== "object" || Array.isArray(body)) return details;

  for (const field of ["code", "name", "description"]) {
    if (!allowed.includes(field) || !Object.hasOwn(body, field)) continue;
    if (field === "description" && body.description === null) continue;

    if (typeof body[field] !== "string") {
      details.push(detail(field, "INVALID_TYPE", `${field} phải là chuỗi.`));
    }
  }

  if (allowed.includes("permissions") &&
      (!Array.isArray(body.permissions) ||
       !body.permissions.every((code) => typeof code === "string"))) {
    details.push(detail("permissions", "INVALID_TYPE", "permissions phải là mảng mã quyền."));
  }

  return details;
}

async function unknownPermissions(codes) {
  const items = await Permission.find({ code: { $in: codes } }).select("code");
  const known = new Set(items.map((item) => item.code));
  return codes.filter((code) => !known.has(code));
}

function permissionNotFound(res, unknown) {
  const details = unknown.map((code) => detail("permissions", "NOT_FOUND", `Quyền '${code}' không tồn tại.`));
  return fail(res, 400, "PERMISSION_NOT_FOUND", "Có mã quyền không tồn tại.", details);
}

router.get("/", requirePermission("roles:read"), async (req, res) => {
  const details = [];
  const { page, limit } = parsePaging(req.query, details);
  const sort = parseSort(req.query.sort ?? "name", ["name", "code", "createdAt"], details);
  const q = searchTerm(req.query.q, details);

  if (details.length) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "Tham số truy vấn không hợp lệ.", details);
  }

  const filter = {};
  if (q) {
    const match = { $regex: escapeRegex(q), $options: "i" };
    filter.$or = [{ name: match }, { code: match }];
  }

  const [roles, totalItems] = await Promise.all([
    Role.find(filter).sort({ ...sort, _id: 1 }).skip((page - 1) * limit).limit(limit),
    Role.countDocuments(filter),
  ]);

  const counts = await Promise.all(roles.map((role) => countUsers(role._id)));
  const data = roles.map((role, index) => roleView(role, counts[index]));

  return res.json({ data, meta: pageMeta(page, limit, totalItems) });
});

router.post("/", requirePermission("roles:create"), serializeWrite(async (req, res) => {
  const body = req.body ?? {};
  const details = roleBodyDetails(body, ["code", "name", "description", "permissions"]);

  if (details.length) {
    return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
  }

  const permissions = [...new Set(body.permissions)];
  const unknown = await unknownPermissions(permissions);
  if (unknown.length) return permissionNotFound(res, unknown);

  const missing = missingPermissions(permissions, req.permissions);
  if (missing.length) {
    return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn thiếu quyền: ${missing.join(", ")}.`);
  }

  const role = await Role.create({
    code: body.code,
    name: body.name,
    description: body.description ?? null,
    permissions,
  });

  return res.location(`${req.baseUrl}/${role.id}`).status(201).json(roleView(role, 0));
}));

router.get("/:roleId", requirePermission("roles:read"), withRole(async (req, res, role) => {
  return res.json(roleView(role, await countUsers(role._id)));
}));

router.patch("/:roleId", requirePermission("roles:update"), serializeWrite(withRole(
  async (req, res, role) => {
    const body = req.body ?? {};
    const fields = ["name", "description"];
    const details = roleBodyDetails(body, fields);

    if (details.length) {
      return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
    }

    for (const field of fields) {
      if (Object.hasOwn(body, field)) role[field] = body[field];
    }

    await role.save();
    return res.json(roleView(role, await countUsers(role._id)));
  }
)));

router.delete("/:roleId", requirePermission("roles:delete"), serializeWrite(withRole(
  async (req, res, role) => {
    if (role.isSystem) {
      return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể xóa vai trò hệ thống.");
    }
    if (await countUsers(role._id)) {
      return fail(res, 409, "ROLE_IN_USE", "Vai trò đang được gán cho người dùng.");
    }

    await role.deleteOne();
    return res.status(204).end();
  }
)));

router.get("/:roleId/permissions", requirePermission("roles:read"), withRole(
  async (req, res, role) => {
    const items = await Permission.find({ code: { $in: role.permissions } })
      .sort({ resource: 1, code: 1 });

    return res.json({ data: items.map(permissionView), meta: { totalItems: items.length } });
  }
));

router.put("/:roleId/permissions", requirePermission("roles:update"), serializeWrite(withRole(
  async (req, res, role) => {
    if (role.isSystem) {
      return fail(res, 409, "SYSTEM_ROLE_PROTECTED", "Không thể đổi quyền của vai trò hệ thống.");
    }

    const body = req.body ?? {};
    const details = roleBodyDetails(body, ["permissions"]);
    if (details.length) {
      return fail(res, 400, "VALIDATION_ERROR", "Dữ liệu đầu vào không hợp lệ.", details);
    }

    const next = new Set(body.permissions);
    const current = new Set(role.permissions);
    const unknown = await unknownPermissions([...next]);
    if (unknown.length) return permissionNotFound(res, unknown);

    const added = [...next].filter((code) => !current.has(code));
    const removed = [...current].filter((code) => !next.has(code));
    const missing = missingPermissions([...added, ...removed], req.permissions);

    if (missing.length) {
      return fail(res, 403, "PRIVILEGE_ESCALATION", `Bạn thiếu quyền: ${missing.join(", ")}.`);
    }

    role.permissions = [...next];
    await role.save();
    return res.json(roleView(role, await countUsers(role._id)));
  }
)));

module.exports = router;