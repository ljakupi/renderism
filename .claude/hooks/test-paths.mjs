// Which files count as tests. One definition, used by the hook that keeps the implementer out of
// them and by the gate script that proves they did not change between RED and GREEN.
const TEST_PATH = [
  /(^|\/)test\//,          // packages/*/test/**, apps/web/test/**
  /(^|\/)e2e\//,           // browser tests
  /\.test\.[cm]?[jt]sx?$/, // any *.test.ts(x) wherever it lives
];

/** `path` is repository-relative or absolute, with forward slashes. */
export const isTestPath = (path) => TEST_PATH.some((pattern) => pattern.test(path.replaceAll("\\", "/")));
