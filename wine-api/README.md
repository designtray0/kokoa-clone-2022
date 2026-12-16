# wine-1217 리뷰 API (Vercel Serverless)

12.17 와인 리스트 페이지(`https://designtray0.github.io/kokoa-clone-2022/`)의 시음 기록을
노션 DB `🍷 12월 17일 와인모임 후기`(`4388382a-982f-81da-9108-f796a4ff9002`,
data source `4388382a-982f-815f-8a5a-000b24bae479`)와 동기화하는 API입니다.

## 환경변수 (Vercel 프로젝트 설정)

| 이름 | 값 |
| --- | --- |
| `NOTION_TOKEN` | Notion Internal Integration `wine-1217-sync` secret |
| `NOTION_DB_ID` | `4388382a-982f-81da-9108-f796a4ff9002` |

Vercel 프로젝트의 Root Directory는 `wine-api`입니다.

## 엔드포인트

- `GET /api/reviews` — 모든 비아카이브 행을
  `{ ok: true, reviews: { "1": { "승한": { buy, rating, note } }, ... }, count, updatedAt }` 로 반환
- `POST /api/reviews` — `{ wineNo, name, buy, rating, note, delete? }`
  - `(와인, 닉네임)` 행이 있으면 `PATCH /v1/pages/{id}`, 없으면 `POST /v1/pages`
  - `delete: true` 면 해당 행을 `archived: true` 로 아카이브

## 카드 번호 ↔ 노션 `와인` select 옵션 매핑

노션 폼에서 만들어진 옵션 번호는 페이지 카드 번호와 다릅니다.
`api/reviews.js`의 `WINE_TO_OPTION` 표가 유일한 기준입니다.

| 카드 | 와인 | 노션 select 옵션 |
| --- | --- | --- |
| 1 | 루이 로드레 컬렉션 245 | `1. 루이 로드레 컬렉션 245` |
| 2 | 아뚜알레 소비뇽 블랑 | `2. 아뚜알레 소비뇽 블랑` |
| 3 | 카스티요 데 아레산 | `5. 카스티요 데 아레산` |
| 4 | 브레드 앤 버터 리저브 | `3. 브레드 앤 버터 리저브` |
| 5 | 베룰포 | `7. 카스텔로 델 테라치오 베룰포` |
| 6 | 투 핸즈 벨라스 가든 | `6. 투 핸즈 벨라스 가든` |
| 7 | 케이머스 | `8. 케이머스 나파밸리` |
| 8 | 오스틴 호프 | `4. 비냐 데 오스틴` |
| 9 | 프레시넷 꼬든 네그로 | `9. 프레시넷 코르동 네그로` |

별점 select 옵션은 `★★★★★ (5점)` … `★☆☆☆☆ (1점)`, 재구매 의향은
`재구매 O` / `보통` / `재구매 X` 입니다. `buy`는 `yes`/`mid`/`no`, `rating`은 0~5 정수입니다.
