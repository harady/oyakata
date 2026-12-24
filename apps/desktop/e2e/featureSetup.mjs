// What the film of setting up a workbench says (`setup` in feature-shots.mjs): a folder is opened, two
// agents work on it side by side, and the workbench gets its name. All of it is made up.
export const SETUP = {
  en: {
    before: 'Main', name: 'Recipe app',
    one: 'Let people put their favorite recipes in the order they like.',
    oneFirst: 'I will start with the list. A long press now picks a recipe up, and it can be moved up and down.',
    oneNext: 'It stays where it is let go, and is there the next time, too. I am writing the tests now.',
    two: 'Search is slow with long words. Find out why.',
    twoFirst: 'Each search reads all 52,000 recipes. With an index, the slowest one goes from 1.8 s to 0.09 s.',
    twoNext: 'The index is in, and it is made anew when a recipe changes. Next, I will compare the results of both.',
  },
  ja: {
    before: 'Main', name: 'レシピのアプリ',
    one: 'お気に入りのレシピを、好きな順に並べられるようにしてください。',
    oneFirst: '一覧の画面から始めます。長く押すとレシピをつかめて、上下に動かせるようにしました。',
    oneNext: '離した所に並び、次に開いたときも同じ順です。続けて、試験を書きます。',
    two: '長い言葉で検索すると遅いです。理由を調べてください。',
    twoFirst: '検索のたびに、レシピ 52,000 件を全部読んでいます。索引を使うと、いちばん遅い検索が 1.8 秒から 0.09 秒になります。',
    twoNext: '索引を入れました。レシピが変わると作り直します。次は、前と同じ結果が出るかを比べます。',
  },
}
