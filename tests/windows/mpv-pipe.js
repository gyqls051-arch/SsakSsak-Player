'use strict';
// 켜져 있는 앱의 mpv 에 물어 지금 무엇을 재생하는지 본다.  node mpv-pipe.js path time-pos …
const fs = require('node:fs');
const net = require('node:net');

const pipes = fs.readdirSync('\\\\.\\pipe\\').filter((name) => name.startsWith('ssakssak-player-'));
const props = process.argv.slice(2);

function ask(name) {
  return new Promise((resolve) => {
    const values = {};
    const socket = net.connect(`\\\\.\\pipe\\${name}`);
    const finish = () => { socket.destroy(); resolve(values); };
    const timer = setTimeout(finish, 5000);
    let text = '';
    socket.on('error', (error) => { values.error = error.message; clearTimeout(timer); finish(); });
    socket.on('connect', () => {
      props.forEach((prop, i) => socket.write(`${JSON.stringify({ command: ['get_property', prop], request_id: 9000 + i })}\n`));
    });
    socket.on('data', (chunk) => {
      text += chunk.toString('utf8');
      const lines = text.split('\n');
      text = lines.pop();
      for (const line of lines) {
        const reply = JSON.parse(line);
        if (!(reply.request_id >= 9000)) continue;
        values[props[reply.request_id - 9000]] = reply.error === 'success' ? reply.data : null;
      }
      if (Object.keys(values).length === props.length) { clearTimeout(timer); finish(); }
    });
  });
}

Promise.all(pipes.map(ask)).then((players) => {
  process.stdout.write(JSON.stringify({ count: pipes.length, player: players[0] ?? null }));
  process.exit(0);
});
