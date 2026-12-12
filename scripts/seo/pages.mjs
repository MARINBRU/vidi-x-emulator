// The pages of the site that should be indexed, and the source files whose
// last change decides the "lastmod" date of each page.
export const SITE_ORIGIN = 'https://marinbrusic.from.hr';

export const PAGES = [
  {
    path: '/',
    title: 'marinbrusic.from.hr — Projects',
    description:
      'Projects by Marin Brusic: a VIDI X hardware and Arduino sketch emulator, LAN file and text sharing tools, and a live HTML editor.',
    sources: ['site/home.html'],
    priority: '1.0',
  },
  {
    path: '/vidix-emulator/',
    title: 'VIDI X Studio — ESP32 Hardware and Arduino Sketch Emulator',
    description:
      'Simulate VIDI X boards, write Arduino C++ and CircuitPython sketches, build visual block programs, and watch them run on a virtual board.',
    sources: ['index.html', 'src'],
    priority: '0.9',
  },
  {
    path: '/localshare/',
    title: 'LocalShare — Local Network File Sharing',
    description:
      'Send files and text to other devices on the same local network. Nothing is written to disk on the server.',
    sources: ['localshare/index.html'],
    priority: '0.7',
  },
  {
    path: '/textshare/',
    title: 'TextShare — Chat Room for Devices on the Same Network',
    description:
      'A small chat room for the devices on your network: one tab per device, typing indicators, images, files, and pasted code blocks.',
    sources: ['textshare/index.html'],
    priority: '0.7',
  },
  {
    path: '/htmlstudio/',
    title: 'HTML Studio — Live HTML Editor',
    description:
      'Write HTML with a live preview beside it. Several tabs, automatic saving in the browser, and a sandboxed preview.',
    sources: ['htmlstudio/index.html'],
    priority: '0.8',
  },
  {
    path: '/chess/',
    title: 'Chess Puzzles — Solve a Random Puzzle',
    description:
      'Free chess puzzles from the public puzzle database of Lichess. Get a random puzzle, find the move, and play against the Lichess engine.',
    sources: ['chess/index.html'],
    priority: '0.8',
  },
];

export function pageUrl(page) {
  return SITE_ORIGIN + page.path;
}

// Every URL the site wants a crawler to know about.
export function allUrls() {
  return PAGES.map(pageUrl);
}
