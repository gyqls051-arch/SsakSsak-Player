'use strict';
// 영상 확장자 목록은 electron/media-extensions.json 한 곳에만 둔다.
// 설치본(파일 연결 · 옛 연결 정리)이 같은 목록을 쓰도록 NSIS 매크로로 바꾼다.
const fs = require('node:fs');
const path = require('node:path');
const { video } = require('../electron/media-extensions.json');

function videoExtensions() {
  const list = video.filter((ext) => /^[a-z0-9]+$/.test(ext));
  if (list.length !== video.length) throw new Error('영상 확장자 목록에 잘못된 값이 있습니다');
  return list;
}

function renderVideoExtensionsNsh() {
  const exts = videoExtensions();
  const macro = (name, body) => [`!macro ${name}`, ...body, '!macroend', ''];
  return [
    '# 자동 생성 (scripts/nsis-video-extensions.js) - 고치지 않는다.',
    ...macro('ssakCleanLegacyVideoExtensions', exts.map((ext) => `  !insertmacro ssakCleanLegacyExt "${ext}"`)),
    ...macro('ssakRegisterVideoExtensions', exts.map((ext) => `  !insertmacro ssakRegisterOpenWith "${ext}"`)),
    ...macro('ssakUnregisterVideoExtensions', exts.map((ext) => `  !insertmacro ssakUnregisterOpenWith "${ext}"`)),
  ].join('\n');
}

function writeVideoExtensionsNsh(target) {
  // makensis 가 UTF-8 로 읽도록 BOM 을 붙인다.
  fs.writeFileSync(target, String.fromCharCode(0xfeff) + renderVideoExtensionsNsh());
}

module.exports = { videoExtensions, renderVideoExtensionsNsh, writeVideoExtensionsNsh };

// build/video-extensions.nsh 는 이 스크립트가 만든 파일이다. media-extensions.json 을 바꾸면
// `npm run nsis:extensions` 로 다시 만들고 시험으로 같은지 확인한다.
if (require.main === module) {
  const target = path.join(__dirname, '..', 'build', 'video-extensions.nsh');
  writeVideoExtensionsNsh(target);
  console.log(`wrote ${path.relative(process.cwd(), target)}`);
}
