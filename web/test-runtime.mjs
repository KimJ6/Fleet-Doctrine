import {readFileSync} from 'node:fs';
const data=source=>'data:text/javascript;base64,'+Buffer.from(source).toString('base64');
const hyperspace=data(readFileSync(new URL('./hyperspace.js',import.meta.url),'utf8'));
const enemyAI=data(readFileSync(new URL('./enemy-ai.js',import.meta.url),'utf8'));
const combatManeuver=readFileSync(new URL('./combat-maneuver.js',import.meta.url),'utf8');
const combat=data(readFileSync(new URL('./combat-resolution.js',import.meta.url),'utf8'));
const control=data(readFileSync(new URL('./movement-control.js',import.meta.url),'utf8'));
const roster=data(readFileSync(new URL('./roster.js',import.meta.url),'utf8'));
const formation=readFileSync(new URL('./formation.js',import.meta.url),'utf8');
const balance=data(readFileSync(new URL('./balance.js',import.meta.url),'utf8'));
const navigation=readFileSync(new URL('./navigation.js',import.meta.url),'utf8');
const muzzle=readFileSync(new URL('./muzzle-pose.js',import.meta.url),'utf8');
const tactics=readFileSync(new URL('./tactics.js',import.meta.url),'utf8');
const cooperation=readFileSync(new URL('./cooperation.js',import.meta.url),'utf8');
const collision=data(readFileSync(new URL('./movement-collision.js',import.meta.url),'utf8'));
export function rewriteGameImports(source,economy,threeURL){
  return source.replace(/\.\/enemy-ai\.js\?v=[\w-]+/,enemyAI).replace(/\.\/hyperspace\.js\?v=[\w-]+/,hyperspace).replace(/\.\/combat-maneuver\.js\?v=[\w-]+/,data(combatManeuver.replace("from 'three'",`from '${threeURL}'`))).replace(/\.\/tactics\.js\?v=[\w-]+/,data(tactics.replace("from 'three'",`from '${threeURL}'`))).replace(/\.\/cooperation\.js\?v=[\w-]+/,data(cooperation.replace("from 'three'",`from '${threeURL}'`))).replace(/\.\/movement-collision\.js\?v=[\w-]+/,collision).replace(/\.\/economy\.js\?v=[\w-]+/,economy).replace(/\.\/roster\.js\?v=[\w-]+/,roster).replace(/\.\/movement-control\.js\?v=[\w-]+/,control).replace(/\.\/combat-resolution\.js\?v=[\w-]+/,combat).replace(/\.\/muzzle-pose\.js\?v=[\w-]+/,data(muzzle.replace("from 'three'",`from '${threeURL}'`))).replace(/\.\/navigation\.js\?v=[\w-]+/,data(navigation.replace("from 'three'",`from '${threeURL}'`).replace(/\.\/balance\.js\?v=[\w-]+/,balance))).replace(/\.\/formation\.js\?v=[\w-]+/,data(formation.replace("from 'three'",`from '${threeURL}'`)));
}
