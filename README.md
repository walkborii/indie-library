# 독립서재 (설치형 개인 블로그 메타 사이트)

유지비 0원, 서버 관리 없이 **GitHub + GitHub Actions + GitHub Pages**만으로 자동 운영되는 초경량 RSS 메타블로그 템플릿입니다.

## 주요 특징
- **유지비 0원**: GitHub 무료 계정만으로 호스팅과 1시간 주기 RSS 자동 수집까지 완료
- **코딩 불필요**: `blogs.json` 파일에 블로그 주소만 추가하면 끝
- **엔진 카테고리 자동 생성**: `blogs.json`에 `"engine": "Bird"` 처럼 새 툴을 적으면 화면 필터에 자동 추가
- **다국어 자동 감지**: 한국어 / 일본어 / 영어 지원 (접속 국가·브라우저 언어 자동 감지 + 수동 전환)
- **통합 RSS & OPML 자동 생성**: 매 수집 시 `feed.xml`과 `blogs.opml` 자동 갱신

## 새 블로그 추가 방법
1. GitHub 저장소에서 `blogs.json` 클릭 → 연필 아이콘(Edit) 클릭
2. 아래 형식으로 한 블록 추가 후 **Commit changes** 클릭:
```json
{
  "name": "블로그 이름",
  "url": "https://example.com",
  "rss": "https://example.com/feed/",
  "engine": "WordPress",
  "description": "한 줄 소개",
  "lang": "ko"
}
```
3. 저장하면 약 1분 뒤 GitHub Actions가 자동으로 RSS를 수집해 사이트에 반영합니다.
