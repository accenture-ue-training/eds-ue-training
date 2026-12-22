const GITHUB_REPO_URL = 'https://github.com/accenture-ue-training/eds-ue-training';

const handlers = {
  'github-repo': () => {
    window.open(GITHUB_REPO_URL, '_blank', 'noopener');
  },
};

export default function init(sk) {
  Object.entries(handlers).forEach(([name, handler]) => {
    sk.addEventListener(`custom:${name}`, handler);
  });
}
