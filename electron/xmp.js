const path = require('node:path');

// Adobe XMP DynamicMedia sidecar generator for Premiere Pro / After Effects.
// Saved as `<video>.xmp` next to the video file → Premiere auto-detects.

function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, (c) => {
    switch (c) {
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '&': return '&amp;';
      case "'": return '&apos;';
      case '"': return '&quot;';
      default: return c;
    }
  });
}

function buildXmpMarkers(captures, fps) {
  const fpsStr = (Number(fps) || 30).toFixed(6);
  const sorted = [...captures].sort((a, b) => a.time - b.time);
  const markerXml = sorted
    .map((c, i) => {
      const frame = Math.max(0, Math.round(Number(c.time) * Number(fps)));
      const name = escapeXml(c.name || `Capture ${i + 1}`);
      return `                        <rdf:li rdf:parseType="Resource">
                           <xmpDM:startTime>${frame}</xmpDM:startTime>
                           <xmpDM:duration>0</xmpDM:duration>
                           <xmpDM:name>${name}</xmpDM:name>
                           <xmpDM:type>Chapter</xmpDM:type>
                        </rdf:li>`;
    })
    .join('\n');

  // eslint-disable-next-line no-irregular-whitespace -- begin="" 안의 U+FEFF(BOM)는 XMP 스펙 필수 마커
  return `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="싹싹김치 플레이어">
   <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about=""
            xmlns:xmpDM="http://ns.adobe.com/xmp/1.0/DynamicMedia/">
         <xmpDM:Tracks>
            <rdf:Bag>
               <rdf:li rdf:parseType="Resource">
                  <xmpDM:trackName>싹싹김치 마커</xmpDM:trackName>
                  <xmpDM:trackType>Cue</xmpDM:trackType>
                  <xmpDM:frameRate>f${fpsStr}</xmpDM:frameRate>
                  <xmpDM:markers>
                     <rdf:Seq>
${markerXml}
                     </rdf:Seq>
                  </xmpDM:markers>
               </rdf:li>
            </rdf:Bag>
         </xmpDM:Tracks>
      </rdf:Description>
   </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
`;
}

/**
 * 원본의 실제 경로에서 마커 파일 이름을 만든다. 파일 이름에만 손대므로 폴더 이름의 점이나
 * 확장자 없는 원본에서도 항상 같은 폴더의 다른 이름이 된다.
 */
function sidecarPath(videoPath, suffix) {
  const { dir, name } = path.parse(videoPath);
  return path.join(dir, `${name}${suffix}`);
}

/**
 * 원본 영상 옆에 만들 마커 파일을 사용자에게 알리고 저장 방법을 정한다.
 * 취소하면 null. Premiere 는 '영상이름.xmp' 만 자동으로 읽으므로, 이미 있으면
 * 덮어쓸지 다른 이름으로 저장할지 고르게 한다. identify 는 기존 파일의 식별값
 * (없으면 null)을 주고, 덮어쓰기를 고르면 묻기 전에 본 그 파일만 교체하도록 함께 돌려준다.
 * verify(원본, 대상)는 대상이 원본이거나 다른 폴더면 던진다.
 */
async function chooseXmpTarget({ videoPath, identify, uniquePath, ask, verify }) {
  const preferred = sidecarPath(videoPath, '.xmp');
  verify(videoPath, preferred); // 원본을 '기존 마커 파일'로 보여 주지 않게 묻기 전에 막는다
  const existing = identify(preferred);
  if (!existing) {
    const choice = await ask({
      message: '원본 영상 옆에 마커 파일을 만들까요?',
      detail: `새로 만들 파일:\n${preferred}\n\n원본 영상은 바뀌지 않습니다. Premiere / After Effects 에서 이 영상을 불러오면 마커가 함께 표시됩니다.`,
      buttons: ['저장하기', '취소'],
      defaultId: 0,
      cancelId: 1,
    });
    return choice === 0 ? { path: preferred, replace: null } : null;
  }

  const alternative = uniquePath(sidecarPath(videoPath, '.ssakssak.xmp'));
  const choice = await ask({
    type: 'warning',
    message: '같은 이름의 마커 파일이 이미 있습니다',
    detail: `기존 파일:\n${preferred}\n\n덮어쓰면 다른 프로그램이 저장한 정보까지 사라지고 되돌릴 수 없습니다.\n\n다른 이름으로 저장하면 기존 파일은 그대로 두지만, Premiere 가 자동으로 읽지는 않습니다.\n${alternative}`,
    buttons: ['다른 이름으로 저장', '덮어쓰기', '취소'],
    defaultId: 0,
    cancelId: 2,
  });
  if (choice === 0) return { path: alternative, replace: null };
  if (choice === 1) return { path: preferred, replace: existing };
  return null;
}

/**
 * 마커 저장 전체 흐름. resolveSource 는 지금 재생 중인 원본의 실제 경로를 돌려주거나
 * 던진다. 묻는 동안 원본 폴더나 대상 파일이 바뀌면 저장하지 않고 다시 묻는다.
 */
async function saveXmpMarkers({ resolveSource, content, identify, uniquePath, ask, verify, write }) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const videoPath = resolveSource();
    const target = await chooseXmpTarget({ videoPath, identify, uniquePath, ask, verify });
    if (!target) return null;
    if (resolveSource() !== videoPath) continue;
    verify(videoPath, target.path);
    try {
      return await write(target.path, content, { replace: target.replace });
    } catch (error) {
      if (error?.code !== 'EEXIST' || error.backup) throw error;
    }
  }
  throw new Error('저장할 위치의 파일이 계속 바뀌어 마커를 저장하지 못했습니다');
}

module.exports = { buildXmpMarkers, chooseXmpTarget, saveXmpMarkers };
