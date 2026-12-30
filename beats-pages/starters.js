// Beats to start from. Squares are written as in the app: x is a normal hit, X a loud one, - a soft one.
// Notes are written as step:height, then *length, for example 4:2*3.
import { newPattern, newRow } from "./beat.js";

const notes = text => text.split(" ").filter(Boolean).map(one => { const [, at, degree, length = 1] = /^(\d+):(\d+)(?:\*(\d+))?$/.exec(one); return { at: Number(at), degree: Number(degree), length: Number(length), level: "x" }; });
const list = [
  { id: "hiphop", name: "Hip hop", about: "Laid back, with room to rap", tempo: 90, swing: .22, key: 9, scale: "minor",
    rows: [["kick"], ["snare", { room: .12 }], ["clap", { volume: .5 }], ["hat"], ["open"], ["sub", { volume: .85, room: 0 }], ["keys", { chords: true, volume: .55, room: .25 }]],
    loops: [[2, ["x.....x..xx.....x.....x...x.x...", "....X.......X.......X.......X..-", "............x...............x...", "x-x-x-x-x-x-x-x-x-x-x-x-x-x-xxx-", "..............x.................", "0:0*5 6:0*2 9:0 10:4*4 16:5*5 22:5*2 26:3*2 28:4*4", "0:0*7 10:4*3 16:5*7 28:4*3"]],
      [2, ["x.....x..xx.....x.....x...x.....", "....X.......X.......X.......X.xx", "", "x-x-x-x-x-x-x-x-x-x-x-x-xxxxxxxx", "", "0:3*5 6:3*2 9:3 10:2*4 16:5*5 22:5*2 26:4*4", "0:3*7 10:2*3 16:5*7 26:4*4"]]], song: [[0, 2], [1, 1], [0, 2]] },
  { id: "house", name: "House", about: "Steady and made for dancing", tempo: 124, swing: .08, key: 0, scale: "minor",
    rows: [["kick"], ["clap", { room: .15 }], ["hat", { volume: .6 }], ["open"], ["shaker"], ["bass", { room: .03 }], ["organ", { chords: true, volume: .5, echo: .2 }]],
    loops: [[2, ["X...X...X...X...X...X...X...X...", "....x.......x.......x.......x...", "x.-.x.-.x.-.x.-.x.-.x.-.x.-.x.-.", "..x...x...x...x...x...x...x...x.", "-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x", "2:0*2 6:0 7:0*2 10:0*2 14:2*2 18:5*2 22:5 23:5*2 26:4*2 30:4*2", "0:0*2 3:0*2 6:0*2 16:5*2 19:5*2 22:5*2 28:4*2"]],
      [2, ["X...X...X...X...X...X...X.X.X.XX", "....x.......x.......x.......x..x", "x.-.x.-.x.-.x.-.x.-.x.-.x.-.x.-.", "..x...x...x...x...x...x...x...x.", "", "2:3*2 6:3 7:3*2 10:3*2 14:4*2 18:0*2 22:0 23:0*2 26:0*2", "0:3*2 3:3*2 6:3*2 16:0*8"]]], song: [[0, 4], [1, 2], [0, 4]] },
  { id: "trap", name: "Trap", about: "Deep kicks and fast hi-hats", tempo: 140, swing: 0, key: 6, scale: "minor",
    rows: [["deep"], ["crisp", { room: .1 }], ["clap", { volume: .7 }], ["hat"], ["open"], ["bell", { volume: .7, echo: .35, room: .3 }], ["sub", { volume: .7, room: 0 }]],
    loops: [[2, ["X.........x...........x...x.....", "........x...............x.......", "........X...............X.......", "x.x.x.x.x.x.xxxxx.x.x.x.x-x-xxxx", "......................x.........", "0:7*3 4:9*2 7:11*3 12:10*2 16:9*3 20:7*2 24:5*6", "0:0*8 10:0*5 22:5*3 26:4*5"]],
      [2, ["X.....x...x.....X.....x...x.x...", "........x...............x.....xx", "........X...............X.......", "x.x.xxx.x.x.x.x.x.x.xxx.x.xxxxxx", "", "0:12*3 4:11*2 7:9*3 12:7*2 16:8*3 20:9*2 24:4*6", "0:3*6 6:3*3 10:3*5 16:5*6 22:4*8"]]], song: [[0, 2], [1, 2], [0, 2]] },
  { id: "lofi", name: "Lo-fi", about: "Dusty and calm, good for studying", tempo: 76, swing: .3, key: 5, scale: "major",
    rows: [["dusty"], ["brush", { room: .15 }], ["hat", { volume: .45 }], ["rim", { volume: .5, echo: .15 }], ["sub", { volume: .7 }], ["keys", { chords: true, volume: .6, room: .35 }], ["pluck", { volume: .4, echo: .35, room: .3 }]],
    loops: [[2, ["x......x..x.....x......x.xx.....", "....x.......x.......x.......x...", "x.x-x.x-x.x-x.x-x.x-x.x-x.x-x.x-", "..............x...........x.....", "0:3*6 7:3*3 11:3*4 16:2*6 23:2*3 26:5*5", "0:3*10 16:2*8 26:5*6", "4:9*2 8:11*2 14:9*4 22:8*2 28:7*4"]],
      [2, ["x......x..x.....x......x..x.....", "....x.......x.......x.......x..-", "x.x-x.x-x.x-x.x-x.x-x.x-x.x-x.x-", "", "0:1*6 7:1*3 11:1*4 16:4*6 23:4*3 26:0*5", "0:1*10 16:4*8 26:0*6", "2:8*2 6:10*2 12:8*4 20:11*2 24:7*6"]]], song: [[0, 2], [1, 1], [0, 2]] },
  { id: "rock", name: "Rock", about: "A drum kit ready for guitars", tempo: 118, swing: 0, key: 4, scale: "minorfive",
    rows: [["kick"], ["snare", { room: .15 }], ["hat"], ["crash"], ["tom"], ["floor"], ["bass", { volume: .7 }]],
    loops: [[2, ["x.....x.x.......x.....x.x.x.....", "....X.......X.......X.......X...", "x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.x.", "x...............................", "", "", "0:0*2 2:0*2 4:0*2 6:0*2 8:0*2 10:0*2 12:1*2 14:1*2 16:2*2 18:2*2 20:2*2 22:2*2 24:3*2 26:3*2 28:4*2 30:4*2"]],
      [1, ["x.......x.......", "....X...X.X.....", "x.x.x.x.........", "", "..........x.xx..", "..............xx", "0:0*2 2:0*2 4:0*2 6:0*2 8:1*4 12:2*4"]]], song: [[0, 3], [1, 1], [0, 3], [1, 1]] },
  { id: "reggaeton", name: "Reggaeton", about: "The bounce that gets a party going", tempo: 94, swing: 0, key: 2, scale: "minor",
    rows: [["kick"], ["snare"], ["rim", { volume: .5 }], ["shaker"], ["conga"], ["sub"], ["pluck", { volume: .6, echo: .25, room: .2 }]],
    loops: [[2, ["X...x...X...x...X...x...X...x...", "...x..x....x..x....x..x....x..x.", "", "x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-x-", "..........x..x............x..xx.", "0:0*3 3:0*3 6:0*2 8:5*3 11:5*3 14:5*2 16:2*3 19:2*3 22:2*2 24:6*3 27:6*3 30:6*2", "0:7*2 3:9*2 6:11*2 11:9*2 14:7*2 16:9*2 19:11*2 22:13*2 27:11*2 30:10*2"]]], song: [[0, 4]] }
];
export const starters = list.map(({ id, name, about, tempo }) => ({ id, name, about, tempo }));

export function start(id, uid) {
  const base = { kind: "cm-beat", version: 1, title: "My beat", tempo: 100, swing: 0, volume: .8, key: 0, scale: "minor", rows: [], patterns: [], song: [], samples: {} };
  const from = list.find(one => one.id === id);
  if (!from) {
    base.rows = ["kick", "snare", "clap", "hat", "open", "sub", "keys"].map(sound => newRow(uid(), sound));
    base.patterns = [newPattern(uid(), "A")];
    base.song = [{ pattern: base.patterns[0].id, times: 4 }];
    return base;
  }
  const rows = from.rows.map(([sound, more]) => newRow(uid(), sound, more));
  const patterns = from.loops.map(([bars, lines], at) => {
    const pattern = newPattern(uid(), "ABCDEFGH"[at], bars);
    lines.forEach((line, index) => { if (line) /:/.test(line) ? pattern.notes[rows[index].id] = notes(line) : pattern.hits[rows[index].id] = line; });
    return pattern;
  });
  return { ...base, title: from.name + " beat", tempo: from.tempo, swing: from.swing, key: from.key, scale: from.scale, rows, patterns, song: from.song.map(([at, times]) => ({ pattern: patterns[at].id, times })) };
}
