const express = require("express");
const Permission = require("../models/Permission");
const { authenticate, requirePermission } = require("../middleware/auth");
const { fail, detail, permissionView } = require("../utils/http");

const router = express.Router();
router.use(authenticate);

router.get("/", requirePermission("permissions:read"), async (req, res) => {
  const { resource } = req.query;

  if (resource !== undefined && (typeof resource !== "string" || !resource.trim())) {
    return fail(res, 400, "INVALID_QUERY_PARAMETER", "resource không hợp lệ.", [
      detail("resource", "INVALID_VALUE", "resource phải là chuỗi có nội dung."),
    ]);
  }

  const filter = resource === undefined ? {} : { resource: resource.trim() };
  const items = await Permission.find(filter).sort({ resource: 1, code: 1 });

  return res.json({
    data: items.map(permissionView),
    meta: { totalItems: items.length },
  });
});

module.exports = router;