function requiredPath(name: string, pattern: RegExp): string {
  const value = process.env[name]
  if (!value || !pattern.test(value)) {
    throw new Error(`Set ${name} to a public path matching ${pattern}`)
  }
  return value
}

export function productionWebContent() {
  const articlePath = requiredPath('VERIFY_ARTICLE_PATH', /^\/en\/articles\/[a-z0-9-]+\/[a-z0-9-]+$/)
  const legacyPostPath = requiredPath('VERIFY_LEGACY_POST_PATH', /^\/post\/[a-z0-9-]+$/)

  return {
    articlePath,
    articleHkPath: articlePath.replace(/^\/en\//, '/zh-hk/'),
    listingPath: articlePath.slice(0, articlePath.lastIndexOf('/')),
    guidePath: requiredPath('VERIFY_GUIDE_PATH', /^\/en\/g\/[a-z0-9-]+$/),
    experiencePath: requiredPath('VERIFY_EXPERIENCE_PATH', /^\/en\/experiences\/[a-z0-9-]+$/),
    legacyPostPath,
    legacyPostHkPath: `/zh-hk${legacyPostPath}`,
  }
}
