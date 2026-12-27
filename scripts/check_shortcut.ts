// Checks the shared "Millim SMS" shortcut before new users get it: nothing private inside, and it does what the server expects.
//   node scripts/check_shortcut.ts [iCloud link]     (without a link: the one in web/src/setupParts.tsx)
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const link = process.argv[2] ?? readFileSync('web/src/setupParts.tsx', 'utf8').match(/const SHORTCUT = '([^']*)'/)?.[1];
const id = link?.match(/^https:\/\/www\.icloud\.com\/shortcuts\/([0-9a-f]{32})$/)?.[1];
if (!id) throw new Error('that is not an iCloud shortcut link');
const record = await (await fetch(`https://www.icloud.com/shortcuts/api/records/${id}`)).json() as any;
const file = Buffer.from(await (await fetch(record.fields.shortcut.value.downloadURL.replace('${f}', 'shortcut.plist'))).arrayBuffer());
const s = JSON.parse(execFileSync('python3', ['-Ic', 'import plistlib,json,sys; print(json.dumps(plistlib.loads(sys.stdin.buffer.read()), default=str))'], { input: file, encoding: 'utf8' }));

let failed = 0;
const ok = (name: string, pass: boolean) => { if (!pass) failed++; console.log(`${pass ? '✓' : '✗'} ${name}`); };
const all = JSON.stringify(s), actions = s.WFWorkflowActions as { WFWorkflowActionIdentifier: string; WFWorkflowActionParameters: any }[];
const [text, get, value, when, show] = actions.map(a => a.WFWorkflowActionParameters), q = s.WFWorkflowImportQuestions ?? [];
ok('the name is "Millim SMS" (the app runs it by name)', record.fields.name.value === 'Millim SMS');
ok('no web address, token or long key inside', !/https?:\/\/|workers\.dev|bearer|authorization/i.test(all) && !/[0-9a-f]{32,}/i.test(all));
ok('the actions, in order', actions.map(a => a.WFWorkflowActionIdentifier.split('.').at(-1)).join(' ') === 'gettext downloadurl getvalueforkey conditional notification conditional conditional');
ok('the link is empty, and asked for when it is added', text.WFTextActionText === '' && q.length === 1 && q[0].ActionIndex === 0 && q[0].ParameterKey === 'WFTextActionText' && !q[0].DefaultValue);
ok('it posts { text } to that link, with no headers', get.WFHTTPMethod === 'POST' && !get.WFHTTPHeaders?.Value.WFDictionaryFieldValueItems.length && get.WFJSONValues.Value.WFDictionaryFieldValueItems.map((f: any) => f.WFKey.Value.string).join() === 'text');
ok('it shows "message", only when there is one', value.WFDictionaryKey === 'message' && when.WFCondition === 100 && JSON.stringify(show.WFNotificationActionBody).includes(value.UUID));
const until = record.fields.signingCertificateExpirationDate?.value;
if (until) console.log(`Apple's signature on it is valid until ${new Date(until).toISOString().slice(0, 10)}`);
process.exit(failed ? 1 : 0);
