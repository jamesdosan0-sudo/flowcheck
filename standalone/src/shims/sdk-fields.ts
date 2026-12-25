// Build-time macro replacement: plain serializable input attributes.
export function actionFields<T extends object = object>(): Record<keyof T, // eslint-disable-next-line @typescript-eslint/no-explicit-any
any> {
  return {
    submitEntry: { url: { maxLength: 500 }, title: { maxLength: 200 }, note: { maxLength: 1000 }, useCase: { maxLength: 300 }, pain: { maxLength: 300 }, website: { maxLength: 200 } },
    describeRecommend: { problem: { maxLength: 500, minLength: 8 } },
    ownLibrary: { query: { maxLength: 120 } },
    analyzeBlueprint: { raw: { maxLength: 2000000 } },
  } as Record<keyof T, // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any>;
}
