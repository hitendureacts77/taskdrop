// The "Request TaskDrop in your area" form (scripts/public-pages.mjs, supabase/functions/area-request).
// A file of its own because the site's script rule allows no inline script. Without it the form stays switched off.
(function () {
  var form = document.getElementById('area-form');
  if (!form) return;
  var button = form.querySelector('button');
  var status = document.getElementById('area-status');
  function say(text, bad) {
    status.textContent = text;
    status.className = bad ? 'status bad' : 'status';
  }
  button.disabled = false;
  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (button.disabled) return;
    var area = form.elements.area;
    if (area.value.trim().length < 2) {
      say('Write the name of your city or area.', true);
      area.focus();
      return;
    }
    button.disabled = true;
    say('Sending…');
    fetch(form.getAttribute('data-endpoint'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ area: area.value, interest: form.elements.interest.value, website: form.elements.website.value }),
    })
      .then(function (res) {
        return res.json().then(function (body) {
          if (!res.ok || !body.ok) {
            say(body.error || 'That did not send. Please try again.', true);
            return;
          }
          form.reset();
          say('Thank you. Your request is in.');
        });
      })
      .catch(function () {
        say('That did not send. Check your connection and try again.', true);
      })
      .then(function () {
        button.disabled = false;
      });
  });
})();
