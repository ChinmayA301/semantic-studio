export function parseGitHub(value) {
  if (typeof value !== 'string' || value.length > 250) throw new Error('Enter a GitHub repository URL or owner/repository.');
  const match = value.trim().match(/^(?:https:\/\/github\.com\/)?([A-Za-z\d](?:[A-Za-z\d-]{0,38}))\/([A-Za-z\d_.-]{1,100})\/?$/);
  if (!match) throw new Error('Use a github.com repository URL or owner/repository.');
  const name = match[2].replace(/\.git$/, '');
  if (!name || name === '.' || name === '..') throw new Error('Enter a valid repository name.');
  return { owner: match[1], name };
}

export async function githubRepository(value, { request = fetch, token = process.env.SS_GITHUB_TOKEN } = {}) {
  const { owner, name } = parseGitHub(value);
  const root = 'https://api.github.com/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name);
  const signal = AbortSignal.timeout(8000);
  async function get(url) {
    const response = await request(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'semantic-studio-local-prototype',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      redirect: 'error', signal,
    });
    if (response.status === 404) throw new Error('GitHub could not find the repository or its branch. Private repositories require a read token.');
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}. Check access or rate limits.`);
    return response.json();
  }
  const metadata = await get(root);
  const branch = metadata.default_branch;
  if (typeof branch !== 'string' || !branch) throw new Error('GitHub did not return a default branch.');
  const commit = await get(root + '/commits/' + encodeURIComponent(branch));
  const head = commit.sha;
  const treeId = commit.commit?.tree?.sha;
  if (!/^[a-f0-9]{40}$/i.test(head ?? '') || !/^[a-f0-9]{40}$/i.test(treeId ?? '')) throw new Error('GitHub did not return a valid revision.');
  const tree = await get(root + '/git/trees/' + treeId + '?recursive=1');
  const paths = tree.tree.filter(item => item.type === 'blob').map(item => item.path);
  return {
    name: owner + '/' + name, branch, sha: head, url: 'https://github.com/' + owner + '/' + name,
    files: paths.slice(0, 30), totalFiles: paths.length, partial: Boolean(tree.truncated || paths.length > 30),
    source: 'github',
  };
}
