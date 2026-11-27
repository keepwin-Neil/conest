import {packager} from '@electron/packager';
import {listPackage} from '@electron/asar';
import path from 'node:path';
import fs from 'node:fs';
const out=process.env.COHABIT_PACKAGE_OUT||'release-story-input-jump-beta1';
if(out!=='release-story-input-jump-beta1')throw new Error('本轮只允许写入 release-story-input-jump-beta1，以保留已接受的旧版本');
if(fs.existsSync(out)||fs.existsSync('reports/home-story-first-line-20261109/candidate-beta1'))throw Error('本候选已冻结，请建立新版本目录');
const outputs=await packager({...process.env.COHABIT_ELECTRON_ZIP_DIR?{electronZipDir:process.env.COHABIT_ELECTRON_ZIP_DIR}:{},dir:'.',name:'CohabitStudio',platform:'win32',arch:'x64',out,overwrite:false,asar:{unpackDir:path.join("node_modules","@img","sharp-win32-x64")},
  ignore:[/^\/(?:test|reports|release(?:-[^/]+)?|data)(?:\/|$)/]});
for(const output of outputs){const files=listPackage(path.join(output,'resources/app.asar')).map(f=>f.replaceAll('\\','/'));
  for(const needed of ['/core/owner-memory-decisions.mjs','/core/memory-candidates.mjs','/core/memory-candidate-policy.mjs','/core/memory-candidate-evidence.mjs','/core/story-policy.mjs','/core/story-work.mjs','/core/story-evidence.mjs','/core/proactive-contact.mjs','/core/contact-time.mjs','/core/contact-answer.mjs','/desktop/contact-notifications.mjs','/core/withdrawal-ledger.mjs','/core/withdrawal-manager.mjs','/core/withdrawal-schema.mjs','/core/database.mjs','/core/schema.mjs','/core/role-models.mjs','/core/model-outcome.mjs','/core/memory-recall.mjs','/core/time-clarification.mjs','/core/memory-policy.mjs','/core/memory-schema.mjs','/core/memory-store.mjs','/core/study-drafts.mjs','/core/study-draft-schema.mjs','/core/backup.mjs','/core/service.mjs','/core/media.mjs','/core/bili-storyboard.mjs','/core/family-schema.mjs','/core/family-policy.mjs','/core/family-room.mjs','/core/bili-feedback.mjs','/core/bili-publish.mjs','/desktop/bili-publish.mjs','/core/bili-view.mjs','/desktop/bili-windows.mjs','/desktop/bili-probe.mjs','/desktop/pets.mjs','/desktop/pet-policy.mjs','/desktop/pet-preload.cjs','/ui/pets.html','/ui/pets.js','/ui/pets.css','/ui/companion-figure.js','/desktop/main.mjs','/desktop/commands.mjs','/desktop/credential-vault.mjs','/desktop/memory-export.mjs','/desktop/preload.cjs','/ui/index.html','/ui/app.js','/ui/style.css','/ui/home-theme.css','/ui/art/home-doorway.webp','/ui/art/home-mom.webp','/ui/art/home-dragon.webp','/ui/art/home-fish.webp'])if(!files.includes(needed))throw new Error('打包遗漏必要文件：'+needed);
  fs.writeFileSync(path.join(output,'启动离线群聊演练.cmd'),'@echo off\r\nstart "" "%~dp0CohabitStudio.exe" --offline-demo\r\n');
  fs.copyFileSync('T08c-a_更正撤回与恢复说明.txt',path.join(output,'记忆更正与恢复说明.txt'));
  fs.copyFileSync('聊天记录与图片说明.txt',path.join(output,'聊天记录与图片说明.txt'));
  fs.copyFileSync('网页阅读与学习笔记说明.txt',path.join(output,'网页阅读与学习笔记说明.txt'));
  fs.copyFileSync('自主阅读计划说明.txt',path.join(output,'自主阅读计划说明.txt'));
  fs.copyFileSync('B站角色窗口说明.txt',path.join(output,'B站角色窗口说明.txt'));
  fs.copyFileSync('B站片段反馈与公开互动说明.txt',path.join(output,'B站片段反馈与公开互动说明.txt'));
  fs.copyFileSync('家庭客厅使用说明.txt',path.join(output,'家庭客厅使用说明.txt'));
  fs.copyFileSync('桌面伙伴使用说明.txt',path.join(output,'桌面伙伴使用说明.txt'));
  fs.copyFileSync('主动联系使用说明.txt',path.join(output,'主动联系使用说明.txt'));
  fs.copyFileSync('共创故事使用说明.txt',path.join(output,'共创故事使用说明.txt'));
  fs.copyFileSync('日常记忆提议使用说明.txt',path.join(output,'日常记忆提议使用说明.txt'));
  console.log('已打包并检查必要文件：'+output);}
