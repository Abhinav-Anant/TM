const express = require("express");
const router=express.Router();
const {protect,adminOnly,allowRoles}=require('../middleware/authMiddleware.js')
const {getUser,getUserById,importMembers,createUser,setUserActive,setUserRole,resetPassword}=require('../controller/user.controller.js')
const {csvUpload,upload}=require('../middleware/uploadMiddleware.js')
const {setAvatar}=require('../controller/file.controller.js')



// Heads need this list to pick assignees - getUser scopes it to their department.
router.get('/',protect, allowRoles("admin","head"),getUser);
// Creating accounts stays admin-only: a head importing a CSV could name any department.
router.post('/import',protect,adminOnly,csvUpload.single('file'),importMembers);
router.post('/',protect,adminOnly,createUser);
router.put('/:id/password',protect,adminOnly,resetPassword);
router.put('/:id/role',protect,adminOnly,setUserRole);
router.get('/:id',protect,getUserById)
// Your own photo, or anyone's if you are an admin (checked in setAvatar).
router.put('/:id/avatar',protect,upload.single('image'),setAvatar)
router.delete('/:id/avatar',protect,setAvatar)

router.put('/:id/active',protect,adminOnly,setUserActive);




module.exports=router;
