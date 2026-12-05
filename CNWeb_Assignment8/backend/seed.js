require("dotenv").config({ quiet: true });

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Permission = require("./models/Permission");
const Role = require("./models/Role");
const User = require("./models/User");

const PERMISSIONS = [
  ["users:read", "Xem người dùng"],
  ["users:create", "Tạo người dùng"],
  ["users:update", "Sửa, khóa hoặc mở khóa người dùng"],
  ["users:delete", "Xóa người dùng"],
  ["roles:read", "Xem vai trò và quyền của vai trò"],
  ["roles:create", "Tạo vai trò"],
  ["roles:update", "Sửa vai trò hoặc thay bộ quyền"],
  ["roles:delete", "Xóa vai trò"],
  ["roles:assign", "Gán hoặc gỡ vai trò"],
  ["permissions:read", "Xem danh mục quyền"],
].map(([code, description]) => {
  const [resource, action] = code.split(":");
  return { code, resource, action, description };
});

const auditorPermissions = ["users:read", "roles:read", "permissions:read"];

const ROLES = [
  {
    code: "super-admin",
    name: "Quản trị viên tối cao",
    isSystem: true,
    permissions: PERMISSIONS.map(({ code }) => code),
  },
  {
    code: "user-manager",
    name: "Quản lý người dùng",
    isSystem: true,
    permissions: [
      ...auditorPermissions,
      "users:create",
      "users:update",
      "roles:assign",
    ],
  },
  {
    code: "auditor",
    name: "Kiểm toán viên",
    isSystem: true,
    permissions: auditorPermissions,
  },
  {
    code: "member",
    name: "Thành viên",
    isSystem: true,
    permissions: [],
  },
  {
    code: "tro-giang",
    name: "Trợ giảng",
    isSystem: false,
    permissions: ["users:read"],
  },
];

const USERS = [
  {
    email: "dung.lc235300@sis.hust.edu.vn",
    fullName: "Lê Công Dũng",
    password: "Admin@2026",
    roles: ["super-admin"],
  },
  {
    email: "Binh.TH235276@sis.hust.edu.vn",
    fullName: "Trịnh Hải Bình",
    password: "Admin@2026",
    roles: ["user-manager"],
  },
  {
    email: "linh.tv235364@sis.hust.edu.vn",
    fullName: "Trần Viết Linh",
    password: "Admin@2026",
    roles: ["auditor"],
  },
  {
    email: "dai.dq235290@sis.hust.edu.vn",
    fullName: "Đào Quốc Đại",
    password: "Admin@2026",
    roles: ["member"],
  },
  {
    email: "Hoang.NP2416209@sis.hust.edu.vn",
    fullName: "Nguyễn Phi Hoàng",
    password: "Admin@2026",
    roles: ["member", "tro-giang"],
  },
];

async function seed() {
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    await Promise.all([Permission.init(), Role.init(), User.init()]);

    for (const permission of PERMISSIONS) {
      if (!(await Permission.exists({ code: permission.code }))) {
        await Permission.create(permission);
      }
    }

    const roleIds = new Map();

    for (const roleData of ROLES) {
      const existing = await Role.findOne({ code: roleData.code });
      const role = existing ?? (await Role.create(roleData));
      roleIds.set(role.code, role._id);
    }

    for (const { email, fullName, password, roles } of USERS) {
      const normalizedEmail = email.trim().toLowerCase();

      if (await User.exists({ email: normalizedEmail })) {
        continue;
      }

      await User.create({
        email: normalizedEmail,
        fullName,
        passwordHash: await bcrypt.hash(password, 10),
        roles: roles.map((code) => roleIds.get(code)),
      });
    }

    console.log("Seed dữ liệu hoàn tất.");
  } finally {
    await mongoose.disconnect();
  }
}

seed().catch((error) => {
  console.error("Seed thất bại:", error.message);
  process.exitCode = 1;
});