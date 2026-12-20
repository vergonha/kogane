import './styles.css';
import { applyFx, scramble } from './lib/fx';
import { mountAsciiField, FACES } from './lib/ascii';

applyFx();
const $ = (id: string) => document.getElementById(id)!;
mountAsciiField($('field') as HTMLCanvasElement);
scramble($('code'));
$('face').textContent = FACES[Math.floor(Math.random() * FACES.length)];
$('back').addEventListener('click', () => (history.length > 1 ? history.back() : (location.href = '/')));
