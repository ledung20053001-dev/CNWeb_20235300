function fail(res, status, code, message, details) {
  const error = { code, message };

  if (details?.length) {
    error.details = details;
  }

  return res.status(status).json({ error });
}

function detail(field, issue, message) {
  return { field, issue, message };
}

function roleSummary(role) {
  return {
    id: String(role._id),
    code: role.code,
    name: role.name,
  };
}

function userView(user) {
  return {
    id: String(user._id),
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    status: user.status,
    roles: user.roles.map(roleSummary),
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function bodyDetails(body, allowed) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [detail("body", "INVALID_TYPE", "Body phải là đối tượng JSON.")];
  }

  return Object.keys(body)
    .filter((field) => !allowed.includes(field))
    .map((field) => detail(field, "FIELD_NOT_ALLOWED", `Không được gửi ${field}.`));
}

function isObjectId(value) {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
}

function parsePaging(query, details) {
  function readNumber(field, fallback, max) {
    const raw = query[field];
    if (raw === undefined) return fallback;

    const value = typeof raw === "string" && /^\d+$/.test(raw)
      ? Number(raw)
      : NaN;

    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
      details.push(detail(field, "OUT_OF_RANGE", `${field} phải là số nguyên từ 1 đến ${max}.`));
      return fallback;
    }

    return value;
  }

  const page = readNumber("page", 1, Number.MAX_SAFE_INTEGER);
  const limit = readNumber("limit", 10, 100);

  if (!Number.isSafeInteger((page - 1) * limit)) {
    details.push(detail("page", "OUT_OF_RANGE", "Vị trí phân trang quá lớn."));
  }

  return { page, limit };
}

function parseSort(raw, allowed, details) {
  const sort = {};

  if (typeof raw !== "string" || !raw.trim()) {
    details.push(detail("sort", "INVALID_VALUE", "sort phải là chuỗi có tên trường."));
    return sort;
  }

  for (const entry of raw.split(",")) {
    const term = entry.trim();
    const field = term.replace(/^-/, "");

    if (!allowed.includes(field)) {
      details.push(detail("sort", "FIELD_NOT_SORTABLE", `Không thể sắp xếp theo '${field}'.`));
      continue;
    }

    sort[field] = term.startsWith("-") ? -1 : 1;
  }

  return sort;
}

function searchTerm(raw, details, minLength = 1) {
  if (raw === undefined) return "";

  if (typeof raw !== "string" || raw.trim().length < minLength) {
    details.push(detail("q", "INVALID_VALUE", `q phải có ít nhất ${minLength} ký tự.`));
    return "";
  }

  return raw.trim();
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pageMeta(page, limit, totalItems) {
  return {
    page,
    limit,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / limit)),
  };
}

function roleView(role, userCount) {
  return {
    ...roleSummary(role),
    description: role.description,
    isSystem: role.isSystem,
    permissions: [...role.permissions],
    userCount,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

function permissionView(permission) {
  const { code, resource, action, description } = permission;
  return { code, resource, action, description };
}

module.exports = {
  fail, detail, roleSummary, userView, bodyDetails, isObjectId,
  parsePaging, parseSort, searchTerm, escapeRegex, pageMeta,
  roleView, permissionView,
};
