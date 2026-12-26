// 아이폰 웹앱 화면: 만들기, 잠금 해제, 목록, 상세, 편집, 내보내기·가져오기, 자동 잠금
import type { Kdbx } from 'kdbxweb';
import {
  addEntry,
  createVault,
  findByUrl,
  describeOpenError,
  mergeVaultFile,
  DifferentVaultError,
  ensureTransferKey,
  generatePassword,
  getPassword,
  listEntries,
  openVault,
  removeEntry,
  saveVault,
  setFavorite,
  dueForChange,
  getRotateDays,
  setRotateDays,
  passwordAgeDays,
  updateEntry,
  vaultName,
  type EntryInput,
  type EntryView,
} from '../core/vault';
import { clearStored, loadStored, markExported, requestPersist, saveStored, type StoredVault } from './storage';
import { field, h } from './dom';
import { encodeEntryForQr, receiveEntryFromQr, vaultFingerprint, DEFAULT_MAX_AGE_MS } from '../core/transfer';
import { qrImage, startScanner, stopCamera } from './qr';
import { fillTab, getActiveTab, isExtension, type FillResult } from './platform';
import { icon, type IconName } from './icons';
import { importEntries, markExisting, readPasswordCsv } from '../core/csv-import';
import { isZip, readCsvFromZip } from '../core/zip';
import { groupByInitial } from '../core/initials';
import { EXTENSION_DOWNLOAD_URL, hasNewVersion } from './update';
import { biometricAvailable, biometricEnabled, disableBiometric, enableBiometric, getBioRecord, unlockWithBiometric } from './biometric';

const AUTO_LOCK_MS = 3 * 60 * 1000;
const CLIPBOARD_CLEAR_MS = 30 * 1000;

let root: HTMLElement;
let db: Kdbx | null = null;
let stored: StoredVault | undefined;
let idleTimer: number | undefined;
let failedAttempts = 0;
let lockedUntil = 0;

function show(...children: (Node | null)[]): void {
  stopCamera();
  root.replaceChildren(...children.filter((c): c is Node => c !== null));
  window.scrollTo(0, 0);
}

function toast(message: string): void {
  const el = h('div', { class: 'toast', role: 'status' }, message);
  document.body.append(el);
  setTimeout(() => el.remove(), 2400);
}

function busy(button: HTMLButtonElement, text: string): () => void {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = text;
  return () => {
    button.disabled = false;
    button.textContent = before;
  };
}

// --- 잠금 ---

function lock(): void {
  stopCamera();
  db = null;
  window.clearTimeout(idleTimer);
  renderUnlock();
}

function touch(): void {
  if (!db) return;
  window.clearTimeout(idleTimer);
  idleTimer = window.setTimeout(lock, AUTO_LOCK_MS);
}

function setupAutoLock(): void {
  for (const ev of ['pointerdown', 'keydown', 'scroll']) {
    document.addEventListener(ev, touch, { passive: true });
  }
  // 홈 화면으로 나가거나 다른 앱으로 바꾸면 바로 잠근다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && db) lock();
  });
}

async function persist(): Promise<void> {
  if (!db) return;
  const bytes = await saveVault(db);
  await saveStored(bytes, stored?.exportedAt ?? null);
  stored = await loadStored();
}

// --- 처음 화면 ---

function renderWelcome(): void {
  show(
    brand('서버 없이 이 기기에만 두는 암호 보관함'),
    h('p', { class: 'lead' }, '암호를 이 기기 안에만, KeePass 형식 파일로 보관해요. 서버로는 아무것도 보내지 않아요.'),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: renderCreate }, '새 보관함 만들기'),
      importButton('보관함 파일 가져오기'),
    ),
  );
}

function renderCreate(): void {
  const name = h('input', { type: 'text', value: '내 보관함', autocomplete: 'off' });
  // 마스터 암호는 직접 외워야 하고 클라우드 암호 관리자에 들어가면 안 되므로 자동 완성·추천을 끈다.
  const pw = h('input', { type: 'password', autocomplete: 'off', 'data-1p-ignore': 'true' });
  const pw2 = h('input', { type: 'password', autocomplete: 'off', 'data-1p-ignore': 'true' });
  const agree = h('input', { type: 'checkbox' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', type: 'submit' }, '만들기');

  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      error.textContent = '';
      if (pw.value.length < 12) return void (error.textContent = '마스터 암호는 12자 이상으로 해 주세요. 단어 4~5개를 이은 문장이 외우기 쉬워요.');
      if (pw.value !== pw2.value) return void (error.textContent = '두 암호가 서로 달라요.');
      if (!agree.checked) return void (error.textContent = '마스터 암호를 잊으면 되살릴 수 없다는 항목을 확인해 주세요.');
      const done = busy(submit, '만드는 중…');
      try {
        db = createVault(pw.value, name.value.trim() || '내 보관함');
        stored = undefined;
        await persist();
        await requestPersist();
        touch();
        renderList();
      } catch (err) {
        error.textContent = `만들지 못했어요: ${(err as Error).message}`;
      } finally {
        done();
      }
    },
  },
    field('보관함 이름', name),
    field('마스터 암호', pw, '12자 이상. 직접 정해서 외워 주세요. 사파리가 강력한 암호를 추천해도 쓰지 마세요.'),
    field('마스터 암호 확인', pw2),
    h('label', { class: 'check' }, agree, h('span', {}, '마스터 암호를 잊으면 저를 포함해 아무도 되살릴 수 없다는 걸 이해했어요.')),
    error,
    h('div', { class: 'actions' }, submit, h('button', { type: 'button', class: 'ghost', onclick: renderWelcome }, '뒤로')),
  );
  show(h('header', { class: 'top' }, h('h1', {}, '새 보관함')), form);
}

// --- 가져오기·내보내기 ---

function importButton(label: string): HTMLElement {
  const input = h('input', { type: 'file', accept: '.kdbx,application/octet-stream', class: 'hidden' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (file) renderImportUnlock(await file.arrayBuffer(), file.name);
  });
  return h('label', { class: 'button ghost' }, label, input);
}

function renderImportUnlock(bytes: ArrayBuffer, fileName: string): void {
  const pw = h('input', { type: 'password', autocomplete: 'current-password' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', type: 'submit' }, '가져오기');
  const replacing = stored !== undefined;
  show(
    h('header', { class: 'top' }, h('h1', {}, '파일 가져오기')),
    h('p', { class: 'lead' }, fileName),
    replacing ? h('p', { class: 'warn' }, '지금 이 기기의 보관함을 이 파일로 바꿔요. 지금 보관함을 먼저 내보내 두는 걸 권해요.') : null,
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const done = busy(submit, '여는 중…');
        try {
          const opened = await openVault(bytes, pw.value);
          ensureTransferKey(opened);
          await disableBiometric();
          db = opened;
          await saveStored(await saveVault(opened), Date.now());
          stored = await loadStored();
          await requestPersist();
          touch();
          renderList();
        } catch (err) {
          error.textContent = describeOpenError(err).message;
        } finally {
          done();
        }
      },
    },
      field('이 파일의 마스터 암호', pw),
      error,
      h('div', { class: 'actions' }, submit, h('button', { type: 'button', class: 'ghost', onclick: () => (db ? renderList() : start()) }, '취소')),
    ),
  );
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// 공유 창은 아이폰처럼 내려받기가 불편한 기기에서만 쓰고, PC는 바로 내려받는다.
function preferShare(): boolean {
  return matchMedia('(pointer: coarse)').matches && !!navigator.canShare;
}

async function exportFile(): Promise<void> {
  if (!db) return;
  const bytes = await saveVault(db);
  const name = `${vaultName(db)}.kdbx`;
  const file = new File([bytes], name, { type: 'application/octet-stream' });
  try {
    if (preferShare() && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
      } catch (err) {
        // 공유 창을 닫은 경우는 내보내지 않은 것으로 둔다.
        if ((err as Error).name === 'AbortError') return;
        // 암호 계산이 길어 공유 창 허용 시간이 지났거나 공유가 막힌 경우 내려받기로 바꾼다.
        download(file);
      }
    } else {
      download(file);
    }
    await markExported();
    stored = await loadStored();
    toast(`${name} 파일을 내보냈어요.`);
    renderList();
  } catch (err) {
    toast(`내보내지 못했어요(${(err as Error).name}: ${(err as Error).message}).`);
  }
}

function mergeButton(): HTMLElement {
  const input = h('input', { type: 'file', accept: '.kdbx,application/octet-stream', class: 'hidden' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (file) renderMerge(await file.arrayBuffer(), file.name);
  });
  return h('label', { class: 'button ghost' }, '다른 기기 파일 합치기', input);
}

function csvButton(): HTMLElement {
  const input = h('input', { type: 'file', accept: '.csv,text/csv,.zip,application/zip', class: 'hidden' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const bytes = await file.arrayBuffer();
    if (!isZip(bytes)) return renderCsvImport(new TextDecoder().decode(bytes), file.name);
    // 아이폰 사파리 내보내기는 ZIP으로 온다. 안의 암호 CSV만 메모리에서 꺼내 읽는다.
    try {
      const csv = await readCsvFromZip(bytes);
      renderCsvImport(csv.text, `${file.name} 안의 ${csv.name}`);
    } catch (err) {
      renderCsvImport('', file.name, (err as Error).message);
    }
  });
  return h('label', { class: 'button ghost' }, '다른 앱 암호 가져오기(CSV·ZIP)', input);
}

// 구글·애플 암호 등에서 내보낸 CSV를 미리 보고 보관함에 넣는다. CSV 내용은 저장하지 않는다.
function renderCsvImport(text: string, fileName: string, zipError?: string): void {
  if (!db) return lock();
  let parsed: ReturnType<typeof readPasswordCsv>;
  try {
    if (zipError) throw new Error(zipError);
    parsed = readPasswordCsv(text);
  } catch (err) {
    show(
      h('header', { class: 'top' }, h('h1', {}, 'CSV 가져오기')),
      h('p', { class: 'error', role: 'alert' }, (err as Error).message),
      h('div', { class: 'actions' }, h('button', { class: 'ghost', onclick: () => void renderMenu() }, '설정으로')),
    );
    return;
  }
  const { entries, skippedNoPassword } = parsed;
  // 항목마다 체크 상자를 두고 고른 것만 넣는다. 보관함에 이미 있는 항목은 처음부터 빼 둔다.
  const existing = markExisting(db, entries);
  const boxes = entries.map((_, i) => h('input', { type: 'checkbox', checked: !existing[i] }));
  const submit = h('button', { class: 'primary' });
  const toggle = h('button', { class: 'ghost', type: 'button' });
  const refresh = (): void => {
    const n = boxes.filter((b) => b.checked).length;
    submit.textContent = `${n}개 가져오기`;
    submit.disabled = n === 0;
    toggle.textContent = n === entries.length ? '모두 빼기' : '모두 고르기';
  };
  boxes.forEach((b) => b.addEventListener('change', refresh));
  toggle.addEventListener('click', () => {
    const on = boxes.some((b) => !b.checked);
    boxes.forEach((b) => (b.checked = on));
    refresh();
  });
  refresh();
  submit.addEventListener('click', async () => {
    const done = busy(submit, '가져오는 중…');
    try {
      const { added, duplicates } = importEntries(db!, entries.filter((_, i) => boxes[i].checked));
      await persist();
      toast(duplicates ? `${added}개를 넣었어요. 이미 있던 ${duplicates}개는 건너뛰었어요.` : `${added}개를 넣었어요.`);
      renderList();
    } finally {
      done();
    }
  });
  const otpCount = entries.filter((e) => e.otp).length;
  const existingCount = existing.filter(Boolean).length;
  show(
    h('header', { class: 'top' }, h('h1', {}, 'CSV 가져오기')),
    h('p', { class: 'lead' }, `${fileName}에서 암호 ${entries.length}개를 찾았어요.${skippedNoPassword ? ` 암호가 없는 ${skippedNoPassword}줄은 뺐어요.` : ''}${otpCount ? ` 2단계 인증 비밀 ${otpCount}개도 함께 옮겨요.` : ''}`),
    h('p', { class: 'hint' }, `넣을 항목만 체크해 주세요.${existingCount ? ` 보관함에 이미 있는 ${existingCount}개는 빼 두었어요.` : ''}`),
    entries.length > 1 ? h('div', { class: 'actions' }, toggle) : null,
    h('ul', { class: 'entries pick' },
      ...entries.map((e, i) => h('li', {}, h('label', {},
        boxes[i],
        h('span', { class: 'row' },
          h('span', { class: 'title' }, e.title),
          h('span', { class: 'meta' }, [existing[i] && '이미 있음', e.url && host(e.url), e.username].filter(Boolean).join(' · ')),
        ),
      ))),
    ),
    h('p', { class: 'warn' }, 'CSV·ZIP 파일에는 암호가 그대로 적혀 있어요. 가져온 뒤에는 그 파일을 지우고, 휴지통도 비워 주세요.'),
    h('p', { class: 'hint' }, '가져온 암호의 바꾼 날은 오늘로 기록돼요.'),
    h('div', { class: 'actions' }, submit, h('button', { class: 'ghost', onclick: () => void renderMenu() }, '취소')),
  );
}

function renderMerge(bytes: ArrayBuffer, fileName: string): void {
  if (!db) return lock();
  const pw = h('input', { type: 'password', autocomplete: 'off' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', type: 'submit' }, '합치기');
  show(
    h('header', { class: 'top' }, h('h1', {}, '파일 합치기')),
    h('p', { class: 'lead' }, fileName),
    h('p', { class: 'hint' }, '다른 기기에서 내보낸 같은 보관함 파일의 바뀐 내용을 이 기기에 합쳐요. 지금 항목은 지우지 않아요. 같은 항목을 양쪽에서 고쳤으면 나중에 고친 쪽이 남아요.'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        const done = busy(submit, '합치는 중…');
        try {
          const { before, after } = await mergeVaultFile(db!, bytes, pw.value);
          await persist();
          toast(`합쳤어요. 항목 ${before}개 → ${after}개.`);
          renderList();
        } catch (err) {
          error.textContent = err instanceof DifferentVaultError ? err.message : describeOpenError(err).message;
        } finally {
          done();
        }
      },
    },
      field('그 파일의 마스터 암호', pw),
      error,
      h('div', { class: 'actions' }, submit, h('button', { type: 'button', class: 'ghost', onclick: () => renderList() }, '취소')),
    ),
  );
  pw.focus();
}

// --- 잠금 해제 ---

function renderUnlock(): void {
  const pw = h('input', { type: 'password', autocomplete: 'current-password' });
  const error = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', type: 'submit' }, '열기');
  const bioBox = h('div', { class: 'stack bio' });
  void getBioRecord().then((record) => {
    if (!record) return;
    const bioButton = h('button', { class: 'primary', type: 'button' }, '지문·Face ID로 열기');
    bioButton.addEventListener('click', async () => {
      if (!stored) return start();
      error.textContent = '';
      const done = busy(bioButton, '확인 중…');
      try {
        // 클릭 직후 바로 생체 인증을 불러야 사파리가 허용한다.
        const password = await unlockWithBiometric(record);
        try {
          db = await openVault(stored.bytes, password);
        } catch {
          // 보관함을 바꿨거나 마스터 암호를 바꾼 뒤라 저장한 암호가 맞지 않는 경우
          await disableBiometric();
          error.textContent = '저장해 둔 지문 열기 정보가 지금 보관함과 맞지 않아 껐어요. 마스터 암호로 열고 다시 켜 주세요.';
          bioButton.remove();
          return;
        }
        failedAttempts = 0;
        touch();
        renderList();
      } catch (err) {
        const name = (err as Error).name;
        error.textContent = name === 'NotAllowedError' ? '생체 인증이 취소됐어요. 다시 누르거나 마스터 암호로 열어 주세요.' : `지문으로 열지 못했어요(${(err as Error).message}).`;
      } finally {
        done();
      }
    });
    bioBox.replaceChildren(bioButton);
  });
  show(
    brand('잠겨 있어요'),
    bioBox,
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (!stored) return start();
        const wait = lockedUntil - Date.now();
        if (wait > 0) return void (error.textContent = `${Math.ceil(wait / 1000)}초 뒤에 다시 해 주세요.`);
        const done = busy(submit, '여는 중…');
        try {
          db = await openVault(stored.bytes, pw.value);
          failedAttempts = 0;
          touch();
          renderList();
        } catch (err) {
          const why = describeOpenError(err);
          if (why.wrongPassword) {
            failedAttempts += 1;
            if (failedAttempts >= 3) lockedUntil = Date.now() + 5000 * (failedAttempts - 2);
          }
          error.textContent = why.message;
          pw.select();
        } finally {
          done();
        }
      },
    },
      field('마스터 암호', pw),
      error,
      h('div', { class: 'actions' }, submit),
    ),
    h('p', { class: 'hint' }, '마스터 암호를 잊었다면 되살릴 방법은 없어요. 백업 파일이 있다면 ',
      h('button', { class: 'link', onclick: renderReset }, '이 기기 보관함 지우기'), ' 뒤 다시 가져올 수 있어요.'),
  );
  pw.focus();
}

function renderReset(): void {
  const confirmInput = h('input', { type: 'text', autocomplete: 'off', placeholder: '지우기' });
  const error = h('p', { class: 'error', role: 'alert' });
  show(
    h('header', { class: 'top' }, h('h1', {}, '보관함 지우기')),
    h('p', { class: 'warn' }, '이 기기에 저장된 보관함을 지워요. 내보낸 백업 파일이 없으면 안의 암호는 다시 볼 수 없어요. 다른 기기나 백업 파일에 있는 보관함은 그대로예요.'),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        if (confirmInput.value.trim() !== '지우기') return void (error.textContent = "확인 칸에 '지우기'라고 적어 주세요.");
        await clearStored();
        stored = undefined;
        db = null;
        toast('이 기기의 보관함을 지웠어요.');
        renderWelcome();
      },
    },
      field("확인을 위해 '지우기'라고 적어 주세요", confirmInput),
      error,
      h('div', { class: 'actions' }, h('button', { class: 'danger', type: 'submit' }, '지우기'), h('button', { type: 'button', class: 'ghost', onclick: renderUnlock }, '취소')),
    ),
  );
}

// --- 확장: 지금 사이트에 채우기 ---

const FILL_MESSAGES: Record<FillResult, string> = {
  filled: '아이디와 암호를 채웠어요.',
  'filled-password-only': '암호만 채웠어요. 아이디 칸을 찾지 못했어요.',
  'username-only': '아이디를 채웠어요. 다음 화면에서 다시 눌러 암호를 채워 주세요.',
  'no-field': '이 페이지에서 로그인 칸을 찾지 못했어요.',
};

async function fillCurrentSite(id: string): Promise<void> {
  if (!db) return lock();
  const tab = await getActiveTab();
  // 채우기 직전에 지금 탭 주소를 다시 확인한다. 저장한 주소와 맞지 않으면 절대 넣지 않는다.
  if (!tab || !tab.url.startsWith('https://') || !findByUrl(db, tab.url).some((e) => e.id === id)) {
    toast('지금 탭 주소가 저장한 주소와 맞지 않아 채우지 않았어요.');
    return;
  }
  const entry = listEntries(db).find((e) => e.id === id)!;
  try {
    toast(FILL_MESSAGES[await fillTab(tab, entry.username, getPassword(db, id))]);
    window.close();
  } catch {
    toast('이 페이지에는 채울 수 없어요(크롬 설정 화면 등).');
  }
}

function siteSection(): HTMLElement | null {
  if (!isExtension || !db) return null;
  const box = h('section', { class: 'site' });
  void getActiveTab().then((tab) => {
    if (!tab || !db) return;
    const matches = tab.url.startsWith('https://') ? findByUrl(db, tab.url) : [];
    box.replaceChildren(
      h('p', { class: 'label' }, `지금 사이트 · ${host(tab.url)}`),
      ...(matches.length
        ? matches.map((e) =>
            h('div', { class: 'site-row' },
              h('span', {}, h('span', { class: 'title' }, e.title || '(제목 없음)'), ' ', h('span', { class: 'meta' }, e.username)),
              h('button', { class: 'primary small', onclick: () => fillCurrentSite(e.id) }, '채우기'),
            ),
          )
        : [h('p', { class: 'hint' }, '이 사이트 주소로 저장한 항목이 없어요.')]),
    );
  });
  return box;
}

// --- 지문 열기 켜기 ---

function renderBioEnable(): void {
  if (!db) return lock();
  const pw = h('input', { type: 'password', autocomplete: 'off' });
  const error = h('p', { class: 'error', role: 'alert' });
  const check = h('button', { class: 'primary', type: 'submit' }, '확인');
  const form = h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      if (!stored) return;
      const done = busy(check, '확인 중…');
      try {
        await openVault(stored.bytes, pw.value);
      } catch (err) {
        error.textContent = describeOpenError(err).message;
        return;
      } finally {
        done();
      }
      // 암호 확인(시간이 걸림)과 생체 인증 등록을 나눠야, 등록 버튼을 누른 바로 그때 패스키를 만들 수 있다.
      const password = pw.value;
      const enroll = h('button', { class: 'primary', type: 'button' }, '지문·Face ID 등록하기');
      enroll.addEventListener('click', async () => {
        const doneEnroll = busy(enroll, '등록 중…');
        try {
          await enableBiometric(password);
          toast('이제 지문·Face ID로 열 수 있어요.');
          renderList();
        } catch (err) {
          const name = (err as Error).name;
          error.textContent = name === 'NotAllowedError' ? '등록이 취소됐어요. 다시 눌러 주세요.' : (err as Error).message;
        } finally {
          doneEnroll();
        }
      });
      form.replaceWith(h('div', { class: 'stack' }, h('p', { class: 'hint' }, '마스터 암호가 맞아요. 아래 버튼을 누르면 기기 생체 인증 창이 떠요.'), enroll, error));
    },
  },
    field('마스터 암호', pw, '확인한 뒤 이 기기의 생체 인증에 묶어 저장해요.'),
    error,
    h('div', { class: 'actions' }, check, h('button', { type: 'button', class: 'ghost', onclick: () => renderList() }, '취소')),
  );
  show(
    h('header', { class: 'top' }, h('h1', {}, '지문으로 열기')),
    h('p', { class: 'lead' }, '마스터 암호를 이 기기에 저장하되, 지문·Face ID로만 풀리는 열쇠로 잠가 둬요. 보관함을 다른 파일로 바꾸면 자동으로 꺼져요.'),
    h('p', { class: 'hint' }, '이 열쇠(패스키)는 아이폰에서는 iCloud 키체인에, 윈도우에서는 Windows Hello에 저장돼요. 패스키만으로는 보관함을 열 수 없고, 이 기기에 저장한 잠긴 암호와 함께 있어야 해요.'),
    form,
  );
  pw.focus();
}

// --- 목록 ---

function host(url: string): string {
  try {
    return new URL(url.includes('://') ? url : `https://${url}`).hostname;
  } catch {
    return url;
  }
}

type Tab = 'home' | 'search' | 'check' | 'settings';

// 아래 탐색 막대: 홈·검색·점검·설정
function nav(active: Tab): HTMLElement {
  const item = (tab: Tab, label: string, name: IconName, go: () => void, badge = 0): HTMLElement =>
    h('button', { type: 'button', 'aria-current': tab === active ? 'page' : undefined, 'aria-label': badge ? `${label}, 바꿀 암호 ${badge}개` : undefined, onclick: go },
      h('span', { class: 'nav-icon' }, icon(name, 22), badge ? h('span', { class: 'badge', 'aria-hidden': 'true' }) : null),
      label);
  const due = db ? dueForChange(db).length : 0;
  return h('nav', { class: 'nav', 'aria-label': '주 메뉴' },
    item('home', '홈', 'home', () => renderList()),
    item('search', '검색', 'search', () => renderSearch()),
    item('check', '점검', 'check', renderCheck, due),
    item('settings', '설정', 'settings', () => void renderMenu()),
  );
}

function brand(sub: string, right?: HTMLElement | null): HTMLElement {
  return h('header', { class: 'brand' },
    h('div', { class: 'brand-top' }, h('span', { class: 'brand-my' }, 'MY'), right ?? null),
    h('h1', {}, 'Keyholder'),
    h('span', { class: 'sub' }, sub),
  );
}

function entryRows(items: EntryView[], empty: string): HTMLElement {
  return h('ul', { class: 'entries' },
    ...(items.length
      ? items.map((e) =>
          h('li', {},
            h('button', { class: 'row', onclick: () => renderDetail(e.id) },
              h('span', { class: 'title' }, e.title || '(제목 없음)'),
              h('span', { class: 'meta' }, [e.url && host(e.url), e.username].filter(Boolean).join(' · ')),
            ),
            h('button', { class: 'copy', 'aria-label': `${e.title || '이 항목'} 암호 복사`, onclick: () => copy(getPassword(db!, e.id), '암호') }, icon('copy', 18)),
          ),
        )
      : [h('li', { class: 'empty' }, empty)]),
  );
}

function sortedEntries(): EntryView[] {
  return listEntries(db!).sort((a, b) => a.title.localeCompare(b.title, 'ko'));
}

function matchEntries(query: string): EntryView[] {
  const q = query.trim().toLowerCase();
  return q ? sortedEntries().filter((e) => [e.title, e.username, e.url].some((v) => v.toLowerCase().includes(q))) : [];
}

// 검색 칸과 결과: 검색어가 있으면 맞는 항목, 없으면 whenEmpty()가 그린 내용을 보여 준다.
function searchArea(query: string, big: boolean, whenEmpty: () => HTMLElement): { input: HTMLInputElement; area: HTMLElement } {
  const input = h('input', { type: 'search', class: big ? 'search-big' : '', placeholder: '사이트나 아이디로 찾기', value: query, autocomplete: 'off', 'aria-label': '찾기' }) as HTMLInputElement;
  const results = h('div', { class: 'search-results' });
  const fill = (): void => {
    const q = input.value.trim();
    results.replaceChildren(q ? entryRows(matchEntries(q), '맞는 항목이 없어요.') : whenEmpty());
  };
  input.addEventListener('input', fill);
  fill();
  return { input, area: h('div', {}, input, results) };
}

function renderList(): void {
  if (!db) return lock();
  const favorites = sortedEntries().filter((e) => e.favorite);
  const needsBackup = !stored?.exportedAt || stored.savedAt > stored.exportedAt;
  const favoritesView = (): HTMLElement =>
    h('section', { class: 'section' },
      h('div', { class: 'section-head' },
        h('span', { class: 'section-label' }, '즐겨찾기'),
        h('button', { class: 'text', onclick: () => renderEdit() }, '+ 새 항목'),
      ),
      favorites.length
        ? entryRows(favorites, '')
        : h('p', { class: 'hint' }, '자주 쓰는 계정을 열고 ☆을 누르면 여기에 모여요. 전체 목록은 검색 탭에 있어요.'),
    );
  const { area } = searchArea('', true, favoritesView);
  show(
    brand('열려 있어요 · 3분 뒤 자동 잠금', h('button', { class: 'ghost small', onclick: lock }, '잠그기')),
    needsBackup
      ? h('div', { class: 'backup-line' },
          h('span', {}, '백업하지 않은 변경이 있어요'),
          h('button', { class: 'link', onclick: exportFile }, '내보내기'))
      : null,
    siteSection(),
    area,
    nav('home'),
  );
}

// 검색 탭: 검색어가 없으면 전체를 첫 글자 묶음으로 접어 보여 주고, 누른 묶음만 펼친다.
const openGroups = new Set<string>();
function groupedList(): HTMLElement {
  const items = sortedEntries();
  const groups = groupByInitial(items);
  const box = h('section', { class: 'section' },
    h('div', { class: 'section-head' },
      h('span', { class: 'section-label' }, `전체 ${items.length}개`),
      h('button', { class: 'text', onclick: () => renderEdit() }, '+ 새 항목'),
    ),
  );
  if (!groups.length) {
    box.append(h('p', { class: 'hint' }, '아직 항목이 없어요. + 새 항목으로 첫 암호를 넣어 보세요.'));
    return box;
  }
  for (const g of groups) {
    const open = openGroups.has(g.key);
    const head = h('button', { class: 'group-head', 'aria-expanded': String(open) },
      h('span', { class: 'group-key' }, g.key),
      h('span', { class: 'group-count' }, `${g.items.length}개 ${open ? '▾' : '▸'}`),
    );
    head.addEventListener('click', () => {
      if (openGroups.has(g.key)) openGroups.delete(g.key); else openGroups.add(g.key);
      box.replaceWith(groupedList());
    });
    box.append(h('div', { class: 'group' }, head, open ? entryRows(g.items, '') : null));
  }
  return box;
}

function renderSearch(query = ''): void {
  if (!db) return lock();
  const { input, area } = searchArea(query, false, groupedList);
  show(h('header', { class: 'top' }, h('h1', {}, '검색')), area, nav('search'));
  if (query) input.focus();
}

const ROTATE_CHOICES = [90, 180, 365];

function ageText(days: number): string {
  if (days < 1) return '오늘 바꿈';
  if (days < 60) return `${days}일 전에 바꿈`;
  if (days < 730) return `${Math.floor(days / 30)}개월 전에 바꿈`;
  return `${Math.floor(days / 365)}년 전에 바꿈`;
}

// 점검: 바꾼 지 오래된 암호를 모아, 주기적으로 바꾸도록 돕는다
function renderCheck(): void {
  if (!db) return lock();
  const days = getRotateDays(db);
  const due = dueForChange(db);
  const all = listEntries(db);
  const oldest = all.reduce<EntryView | null>((o, e) => (!o || e.passwordChangedAt < o.passwordChangedAt ? e : o), null);
  const choice = (d: number): HTMLElement =>
    h('button', { type: 'button', class: d === days ? 'small primary' : 'small ghost', 'aria-pressed': d === days ? 'true' : 'false', onclick: async () => {
      setRotateDays(db!, d);
      await persist();
      renderCheck();
    } }, d === 365 ? '1년' : `${d}일`);
  show(
    h('header', { class: 'top' }, h('h1', {}, '점검')),
    h('p', { class: 'lead' }, `암호를 바꾼 지 ${days === 365 ? '1년' : `${days}일`}이 지나면 여기에 모아요. 유출이 의심되면 주기와 상관없이 바로 바꿔 주세요.`),
    h('div', { class: 'section' },
      h('div', { class: 'section-head' }, h('span', { class: 'section-label' }, '바꿀 주기')),
      h('div', { class: 'choices', role: 'group', 'aria-label': '바꿀 주기' }, ...ROTATE_CHOICES.map(choice)),
    ),
    h('section', { class: 'section' },
      h('div', { class: 'section-head' }, h('span', { class: 'section-label' }, `바꿀 때가 됐어요 ${due.length}개`)),
      h('ul', { class: 'entries' },
        ...(due.length
          ? due.map((e) =>
              h('li', {}, h('button', { class: 'row', onclick: () => renderDetail(e.id) },
                h('span', { class: 'title' }, e.title || '(제목 없음)'),
                h('span', { class: 'meta' }, [ageText(passwordAgeDays(e)), e.url && host(e.url)].filter(Boolean).join(' · ')),
              )),
            )
          : [h('li', { class: 'empty' }, all.length && oldest
              ? `바꿀 때가 된 암호가 없어요. 가장 오래된 암호는 '${oldest.title || '(제목 없음)'}'이고 ${ageText(passwordAgeDays(oldest))}.`
              : '아직 항목이 없어요.')]),
      ),
      due.length ? h('p', { class: 'hint' }, '항목을 눌러 사이트에서 암호를 바꾼 뒤, 고치기에서 새 암호를 저장하면 목록에서 빠져요.') : null,
    ),
    nav('check'),
  );
}

const APP_ADDRESS = 'https://choan616.github.io/password-vault/';

// 마스터 암호를 잊을 때를 대비한 인쇄용 한 장. 마스터 암호는 화면에 넣지 않고 종이에 손으로 적는다.
async function renderEmergencySheet(): Promise<void> {
  if (!db) return lock();
  const name = vaultName(db);
  const today = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
  const blank = (label: string, tall = false): HTMLElement =>
    h('div', { class: 'sheet-field' }, h('span', { class: 'sheet-label' }, label), h('div', { class: tall ? 'sheet-blank tall' : 'sheet-blank' }));
  const fact = (label: string, value: string): HTMLElement =>
    h('div', { class: 'sheet-field' }, h('span', { class: 'sheet-label' }, label), h('span', { class: 'sheet-value' }, value));
  show(
    h('header', { class: 'top' }, h('h1', {}, '비상 시트')),
    h('p', { class: 'lead' }, '인쇄한 뒤 마스터 암호를 손으로 적어 안전한 곳에 둬요. 화면에는 마스터 암호를 넣지 않아요.'),
    h('section', { class: 'sheet' },
      h('h2', {}, 'My Keyholder 비상 시트'),
      h('p', { class: 'sheet-note' }, '마스터 암호를 잊었을 때 보관함을 여는 종이예요. 다른 사람에게 보여 주지 말고, 사진으로 찍어 두지 마세요.'),
      fact('만든 날', today),
      fact('보관함 이름', name),
      fact('보관함 지문', await vaultFingerprint(db)),
      fact('앱 주소', APP_ADDRESS),
      blank('마스터 암호 (손으로 적기)', true),
      blank('백업 파일을 둔 곳'),
      h('h3', {}, '여는 순서'),
      h('ol', {},
        h('li', {}, '앱 주소를 열어요. 앱을 쓸 수 없으면 KeePassXC(PC)나 KeePassium(아이폰)을 설치해요.'),
        h('li', {}, `백업 파일(${name}.kdbx)을 가져와요.`),
        h('li', {}, '이 종이에 적은 마스터 암호를 넣어요.'),
      ),
      h('p', { class: 'sheet-note' }, '이 종이와 백업 파일은 서로 다른 곳에 둬요. 둘을 함께 가진 사람은 보관함을 열 수 있어요. 마스터 암호를 바꾸면 새로 인쇄해요.'),
    ),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: () => window.print() }, '인쇄하기'),
      h('button', { class: 'ghost', onclick: () => void renderMenu() }, '설정으로'),
    ),
  );
}

async function renderMenu(): Promise<void> {
  if (!db) return lock();
  const print = await vaultFingerprint(db);
  show(
    h('header', { class: 'top' }, h('h1', {}, '설정')),
    h('div', { class: 'stack' },
      isExtension ? null : h('button', { class: 'ghost', onclick: renderReceive }, 'QR로 암호 받기'),
      (await biometricAvailable())
        ? (await biometricEnabled())
          ? h('button', { class: 'ghost', onclick: async () => { await disableBiometric(); toast('지문 열기를 껐어요.'); void renderMenu(); } }, '지문·Face ID로 열기 끄기')
          : h('button', { class: 'ghost', onclick: renderBioEnable }, '지문·Face ID로 열기 켜기')
        : null,
      h('button', { class: 'ghost', onclick: exportFile }, '보관함 파일 내보내기'),
      mergeButton(),
      csvButton(),
      importButton('보관함 파일 가져오기(지금 보관함을 바꿔요)'),
      h('button', { class: 'ghost', onclick: () => void renderEmergencySheet() }, '비상 시트 만들기'),
    ),
    h('p', { class: 'hint' }, `이 보관함 지문: `, h('strong', { class: 'mono' }, print), '. QR을 주고받는 두 기기의 지문이 같아야 해요.'),
    h('p', { class: 'hint' }, '내보낸 파일은 KeePassXC나 KeePassium에서도 열려요. 파일은 잠겨 있어서 메신저나 케이블로 옮겨도 마스터 암호 없이는 못 열어요.'),
    nav('settings'),
  );
}

// --- 상세 ---

async function copy(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${label}를 복사했어요. 30초 뒤에 지우기를 시도해요.`);
    setTimeout(() => {
      // iOS에서는 앱이 화면에 있을 때만 지워질 수 있다(실기기 확인 필요).
      navigator.clipboard.writeText('').catch(() => undefined);
    }, CLIPBOARD_CLEAR_MS);
  } catch {
    toast('복사하지 못했어요.');
  }
}

function renderDetail(id: string): void {
  if (!db) return lock();
  const e = listEntries(db).find((x) => x.id === id);
  if (!e) return renderList();
  const secret = h('span', { class: 'secret' }, '••••••••••');
  let shown = false;
  const toggle = h('button', { class: 'link', onclick: () => {
    shown = !shown;
    secret.textContent = shown ? getPassword(db!, id) : '••••••••••';
    toggle.textContent = shown ? '숨기기' : '보기';
  } }, '보기');

  const rows: [string, Node][] = [
    ['아이디', h('span', {}, e.username || '-')],
    ['암호', h('span', { class: 'inline' }, secret, toggle)],
    ['주소', h('span', {}, e.url || '-')],
    ['바꾼 때', h('span', {}, ageText(passwordAgeDays(e)))],
  ];
  show(
    h('header', { class: 'top' }, h('h1', {}, e.title || '(제목 없음)'), h('button', { class: 'ghost small', onclick: () => renderList() }, '목록')),
    h('dl', { class: 'detail' }, ...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
      e.notes ? h('dt', {}, '메모') : null, e.notes ? h('dd', { class: 'notes' }, e.notes) : null),
    h('div', { class: 'stack' },
      isExtension ? h('button', { class: 'primary', onclick: () => fillCurrentSite(id) }, '이 페이지에 채우기') : null,
      h('button', { class: isExtension ? 'ghost' : 'primary', onclick: () => copy(getPassword(db!, id), '암호') }, '암호 복사'),
      e.username ? h('button', { class: 'ghost', onclick: () => copy(e.username, '아이디') }, '아이디 복사') : null,
      e.url ? h('a', { class: 'button ghost', href: e.url.includes('://') ? e.url : `https://${e.url}`, target: '_blank', rel: 'noopener noreferrer' }, '사이트 열기') : null,
      h('button', { class: 'ghost', onclick: async () => {
        setFavorite(db!, id, !e.favorite);
        await persist();
        toast(e.favorite ? '즐겨찾기에서 뺐어요.' : '즐겨찾기에 넣었어요.');
        renderDetail(id);
      } }, e.favorite ? '즐겨찾기에서 빼기' : '즐겨찾기에 넣기'),
      h('button', { class: 'ghost', onclick: () => renderSend(id) }, 'QR로 보내기'),
      h('button', { class: 'ghost', onclick: () => renderEdit(e) }, '고치기'),
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm(`'${e.title}' 항목을 지울까요? KeePass 휴지통으로 옮겨져요.`)) return;
        removeEntry(db!, id);
        await persist();
        toast('지웠어요.');
        renderList();
      } }, '지우기'),
    ),
  );
}

// --- QR 보내기·받기 ---

async function renderSend(id: string): Promise<void> {
  if (!db) return lock();
  const e = listEntries(db).find((x) => x.id === id);
  if (!e) return renderList();
  let img: HTMLImageElement | null = null;
  let error = '';
  try {
    img = h('img', { class: 'qr', alt: `${e.title} 전송용 QR`, src: await qrImage(await encodeEntryForQr(db, id)) });
  } catch (err) {
    error = (err as Error).message;
  }
  const minutes = Math.round(DEFAULT_MAX_AGE_MS / 60000);
  show(
    h('header', { class: 'top' }, h('h1', {}, 'QR로 보내기'), h('button', { class: 'ghost small', onclick: () => renderDetail(id) }, '닫기')),
    h('p', { class: 'lead' }, `'${e.title || '(제목 없음)'}' 항목이에요. 다른 기기에서 앱을 열고 'QR로 암호 받기'로 찍어 주세요.`),
    img,
    error ? h('p', { class: 'error' }, error) : null,
    h('p', { class: 'hint' }, `보관함 지문 `, h('strong', { class: 'mono' }, await vaultFingerprint(db)), `. 받는 기기의 지문도 같아야 해요. 이 QR은 ${minutes}분 동안만 받을 수 있어요.`),
  );
}

async function renderReceive(): Promise<void> {
  if (!db) return lock();
  const print = await vaultFingerprint(db);
  const video = h('video', { class: 'camera', playsinline: true, muted: true });
  const status = h('p', { class: 'hint', role: 'status' }, '카메라를 켜는 중…');
  show(
    h('header', { class: 'top' }, h('h1', {}, 'QR로 받기'), h('button', { class: 'ghost small', onclick: () => renderList() }, '닫기')),
    video,
    status,
    h('p', { class: 'hint' }, '이 기기 보관함 지문 ', h('strong', { class: 'mono' }, print)),
  );
  startScanner(video, async (text) => {
    status.textContent = '읽었어요. 저장하는 중…';
    try {
      const result = await receiveEntryFromQr(db!, text);
      await persist();
      toast(result.action === 'added' ? '새 항목으로 저장했어요.' : '같은 항목이 있어서 새 내용으로 바꿨어요.');
      renderDetail(result.id);
    } catch (err) {
      status.textContent = `${(err as Error).message}. 다시 찍으려면 닫고 다시 열어 주세요.`;
    }
  })
    .then(() => {
      status.textContent = '보내는 기기에 띄운 QR을 화면 가운데에 맞춰 주세요.';
    })
    .catch(() => {
      status.textContent = '카메라를 쓸 수 없어요. 설정에서 이 앱(사파리)의 카메라 접근을 허용해 주세요.';
    });
}

// --- 추가·고치기 ---

function renderEdit(existing?: EntryView): void {
  if (!db) return lock();
  const title = h('input', { type: 'text', value: existing?.title ?? '', autocomplete: 'off', required: true });
  const username = h('input', { type: 'text', value: existing?.username ?? '', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false' });
  const password = h('input', { type: 'text', value: existing ? getPassword(db, existing.id) : '', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', class: 'mono' });
  const url = h('input', { type: 'url', value: existing?.url ?? '', autocomplete: 'off', placeholder: 'https://', inputmode: 'url' });
  const notes = h('textarea', { rows: '3' }, existing?.notes ?? '');
  const gen = h('button', { type: 'button', class: 'link', onclick: () => (password.value = generatePassword()) }, '새로 만들기');
  const submit = h('button', { class: 'primary', type: 'submit' }, '저장');

  show(
    h('header', { class: 'top' }, h('h1', {}, existing ? '고치기' : '추가')),
    h('form', {
      onsubmit: async (ev) => {
        ev.preventDefault();
        const input: EntryInput = {
          title: title.value.trim(),
          username: username.value.trim(),
          password: password.value,
          url: url.value.trim(),
          notes: notes.value,
        };
        const done = busy(submit, '저장 중…');
        try {
          const id = existing ? (updateEntry(db!, existing.id, input), existing.id) : addEntry(db!, input);
          await persist();
          renderDetail(id);
        } finally {
          done();
        }
      },
    },
      field('제목', title),
      field('아이디', username),
      h('label', { class: 'field' }, h('span', { class: 'label' }, '암호 ', gen), password),
      field('주소', url, '자동 채우기와 검색에 써요.'),
      field('메모', notes),
      h('div', { class: 'actions' }, submit, h('button', { type: 'button', class: 'ghost', onclick: () => (existing ? renderDetail(existing.id) : renderList()) }, '취소')),
    ),
  );
  if (!existing) title.focus();
}

// --- 시작 ---

async function start(): Promise<void> {
  stored = await loadStored();
  if (stored) renderUnlock();
  else renderWelcome();
}

// --- 키보드 ---

// 아이폰은 키보드가 올라오면 보이는 영역만 줄고 화면이 밀린다. 그동안 아래 막대를 숨기고,
// 키보드가 내려가면 한 화면에 다 들어가는 페이지는 맨 위로 되돌린다.
function watchKeyboard(): void {
  const vv = window.visualViewport;
  if (!vv) return;
  vv.addEventListener('resize', () => {
    document.body.classList.toggle('keyboard', window.innerHeight - vv.height > 150);
  });
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
      if (!typing && document.documentElement.scrollHeight <= window.innerHeight + 1) window.scrollTo(0, 0);
    }, 100);
  });
}

// --- 새 버전 알림 ---

let updateShown = false;

async function checkForUpdate(): Promise<void> {
  if (updateShown || !(await hasNewVersion())) return;
  updateShown = true;
  const bar = h('div', { class: 'update', role: 'status' },
    h('span', {}, isExtension ? '새 확장 버전이 있어요.' : '새 버전이 있어요.'),
    isExtension
      ? h('a', { class: 'button small primary', href: EXTENSION_DOWNLOAD_URL, target: '_blank', rel: 'noopener noreferrer' }, '내려받기')
      : h('button', { class: 'small primary', onclick: () => location.reload() }, '새로 고침'),
  );
  document.body.prepend(bar);
}

export function mount(el: HTMLElement): void {
  root = el;
  setupAutoLock();
  void start();
  void checkForUpdate();
  watchKeyboard();
  // 홈 화면 앱은 닫지 않고 오래 켜 두기 쉬워서, 다시 화면에 나올 때마다 확인한다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkForUpdate();
  });
}
