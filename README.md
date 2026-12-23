# password-vault

서버에 저장하지 않는 개인 암호 관리 앱이에요.

- 보관함은 KeePass(KDBX4) 형식 파일로 내 기기 안에만 둬요. KeePassXC나 KeePassium으로도 같은 파일을 열 수 있어요.
- 같은 웹 코드로 PC는 크롬 확장, 아이폰은 홈 화면 웹앱으로 써요.
- 두 기기 사이에는 앱의 '암호 보내기'·'암호 받기'로 항목 하나씩 QR 한 장에 담아 옮겨요. QR 내용은 보관함 안의 전송 키로 암호화돼요.
- 마스터 암호를 잊으면 아무도 되살릴 수 없어요.

계획과 결정은 [checklist.md](checklist.md), [context-notes.md](context-notes.md)에 있어요.

## 개발

```bash
npm install
npm test
npm run typecheck
```
