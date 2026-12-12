HOW TO ADD ANOTHER GAME TO THE HOME SCREEN
1. Put your game as ONE self-contained html file in this folder, e.g. mygame.html
   (it opens inside the app, so use relative paths or inline everything).
2. Add it to games.json, for example:
   [{"file":"mygame.html","title":"My Game","sub":"Short description","icon":"🚀"}]
3. Push to GitHub. The APK build puts it on the home screen next to Valley Creature Collector (two cards per row).
