// De downloadknop wijst altijd naar de nieuwste APK van deze fork.
// Zonder dit script (of als GitHub even niet antwoordt) gaat de knop naar de pagina met de nieuwste release.
(function () {
  "use strict";

  var REPO = "yuliankanters2011-tech/couch-tv";
  var button = document.getElementById("download");
  var meta = document.getElementById("download-meta");
  if (!button || !meta || !window.fetch) return;

  function when(iso) {
    try {
      return new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
    } catch (e) {
      return "";
    }
  }

  function size(bytes) {
    return (bytes / 1048576).toFixed(1).replace(".", ",") + " MB";
  }

  fetch("https://api.github.com/repos/" + REPO + "/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
    .then(function (answer) {
      if (!answer.ok) throw new Error("HTTP " + answer.status);
      return answer.json();
    })
    .then(function (release) {
      var assets = release.assets || [];
      var apk = null;
      for (var i = 0; i < assets.length; i++) {
        if (/\.apk$/i.test(assets[i].name || "")) { apk = assets[i]; break; }
      }
      if (apk && apk.browser_download_url) button.href = apk.browser_download_url;
      var parts = [];
      if (apk && apk.name) parts.push(apk.name);
      if (release.tag_name) parts.push("versie " + String(release.tag_name).replace(/^v/, ""));
      if (release.published_at) parts.push(when(release.published_at));
      if (apk && apk.size) parts.push(size(apk.size));
      if (parts.length) meta.textContent = parts.join(" · ");
    })
    .catch(function () {
      // De knop wijst dan nog naar de pagina met de nieuwste release op GitHub.
    });
})();
