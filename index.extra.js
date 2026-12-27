
    (function () {
      const toggle = document.getElementById("toggleAddForm");
      const card = document.getElementById("addLinkCard");
      toggle.addEventListener("click", function () {
        card.hidden = !card.hidden;
        toggle.setAttribute("aria-expanded", String(!card.hidden));
        if (!card.hidden) document.getElementById("urlInput").focus();
      });
      document.querySelectorAll(".tab-btn").forEach(function (button) {
        button.addEventListener("click", function () {
          document.querySelectorAll(".tab-btn").forEach(function (b) { b.removeAttribute("aria-current"); });
          button.setAttribute("aria-current", "page");
        });
      });
      document.querySelector(".tab-btn.active").setAttribute("aria-current", "page");
      document.querySelectorAll(".chip, .dropzone").forEach(function (el) {
        el.tabIndex = 0;
        el.setAttribute("role", "button");
        el.addEventListener("keydown", function (event) {
          if (event.key === "Enter" || event.key === " ") { event.preventDefault(); el.click(); }
        });
      });
    })();
    document.getElementById('logoutBtn').addEventListener('click', async () => {
      if (!confirm('Выйти из аккаунта?')) return;
      await db.auth.signOut();
    });
  