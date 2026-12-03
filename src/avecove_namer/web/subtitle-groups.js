/* Curated by TMDb TV ID; this is not an attribution of a particular library file. */
(() => {
  const teams = {
    wardrobe: {
      label: '衣柜字幕组', color: 'purple',
      works: [[1399, '权力的游戏', 'https://www.nfpeople.com/article/7301']],
    },
    yyets: {
      label: '人人影视 · YYeTs', color: 'teal',
      works: [
        [1425, '纸牌屋（美版）', 'https://www.yysub.net/resource/28793'],
        [1396, '绝命毒师', 'https://www.yysub.net/resourcelist?channel=tv&page=3&sort=views'],
        [19885, '神探夏洛克', 'https://yysub.net/subtitle/51097'],
      ],
    },
  };
  const recommendations = (kind, id) => kind === 'tv'
    ? Object.values(teams).filter(team => team.works.some(([workId]) => workId === Number(id))) : [];
  function render(host, kind, id) {
    if (!host) return;
    host.replaceChildren();
    const matches = recommendations(kind, id);
    host.hidden = !matches.length;
    if (!matches.length) return;
    const title = document.createElement('h3');
    title.textContent = '推荐字幕组';
    host.append(title);
    for (const team of matches) {
      const details = document.createElement('details');
      details.className = 'subtitle-team subtitle-team-' + team.color;
      const toggle = document.createElement('summary');
      toggle.textContent = team.label;
      const caption = document.createElement('p');
      caption.textContent = '代表作品';
      const works = document.createElement('ul');
      for (const [workId, name, source] of team.works) {
        const row = document.createElement('li');
        const link = document.createElement('a');
        link.href = source;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = name + (Number(id) === workId ? ' · 本剧' : '');
        row.append(link);
        works.append(row);
      }
      details.append(toggle, caption, works);
      host.append(details);
    }
  }
  window.AveCoveSubtitleGroups = {render, recommendations};
})();
