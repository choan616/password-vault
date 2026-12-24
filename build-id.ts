// 빌드 식별자: Actions에서는 커밋 앞 7자리, 내 컴퓨터에서는 dev(업데이트 확인을 하지 않음)
export const BUILD_ID = (process.env.GITHUB_SHA ?? '').slice(0, 7) || 'dev';
