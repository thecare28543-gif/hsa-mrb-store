/* HSA MRB Store · animated Seagate logo (user 2026-12-14: "draw the logo with a line", "make it spectacular")
   Finds every .logo.lab and puts an SVG in it: a glowing line + comet traces the outline, the green fill floods in
   with a light burst + ring, then a shine sweeps across every few seconds. Hover / click replays it.
   Outline traced from lib/seagate-logo.png (viewBox 400 x 371). Reduced-motion users see the finished logo. */
(function(){
  var D = 'M151 0 L158 14 L119 37 L116 40 L101 50 L83 66 L82 66 L55 94 L45 108 L34 129 L34 131 L32 134 L32 136 L30 140 L30 143 L28 148 L28 153 L27 154 L27 177 L28 178 L28 182 L29 183 L29 186 L30 187 L31 192 L35 200 L48 214 L54 218 L60 221 L62 221 L66 223 L69 223 L70 224 L74 224 L75 225 L86 225 L87 226 L89 226 L90 225 L100 225 L101 224 L111 223 L112 222 L115 222 L116 221 L118 221 L122 219 L125 219 L128 217 L136 215 L165 202 L167 200 L176 196 L178 194 L183 192 L198 182 L201 181 L220 168 L238 151 L245 140 L247 130 L246 129 L246 125 L244 121 L239 116 L232 113 L220 113 L219 114 L214 115 L188 129 L168 143 L165 144 L154 152 L151 153 L139 161 L122 169 L120 169 L117 171 L110 172 L109 173 L96 174 L95 173 L86 172 L82 170 L73 162 L70 157 L70 155 L68 151 L68 135 L69 134 L69 131 L70 130 L71 125 L76 115 L84 104 L105 84 L136 63 L139 62 L151 54 L156 52 L158 50 L191 34 L193 34 L204 29 L206 29 L216 25 L219 25 L223 23 L226 23 L231 21 L235 21 L236 20 L241 20 L242 19 L249 19 L250 18 L264 18 L265 17 L286 18 L287 19 L294 19 L295 20 L299 20 L300 21 L311 23 L312 24 L323 27 L328 30 L330 30 L336 33 L338 35 L349 41 L357 48 L358 48 L371 61 L371 62 L378 70 L383 79 L385 81 L392 96 L392 98 L395 105 L395 108 L396 109 L396 113 L397 114 L397 118 L398 119 L398 126 L399 127 L399 148 L398 149 L398 157 L397 158 L396 167 L395 168 L394 175 L392 179 L392 182 L391 183 L390 188 L388 191 L388 193 L386 196 L386 198 L383 203 L383 205 L379 213 L377 215 L372 225 L355 249 L344 261 L344 262 L317 289 L316 289 L299 305 L275 323 L260 333 L257 334 L252 338 L212 359 L210 359 L199 365 L197 365 L187 370 L186 365 L185 364 L185 361 L184 360 L184 357 L183 356 L183 353 L182 352 L182 349 L181 348 L181 345 L180 344 L180 341 L179 340 L179 337 L178 336 L178 333 L177 332 L177 329 L176 328 L176 325 L174 320 L222 296 L224 294 L232 290 L247 280 L263 268 L267 264 L268 264 L280 253 L281 253 L309 225 L309 224 L315 218 L327 202 L328 199 L332 194 L341 176 L341 174 L344 168 L345 162 L347 158 L348 150 L349 149 L349 144 L350 143 L350 120 L349 119 L349 114 L348 113 L347 106 L344 100 L344 98 L339 88 L333 79 L328 74 L328 73 L315 61 L306 56 L304 54 L293 49 L291 49 L281 45 L277 45 L276 44 L272 44 L271 43 L246 42 L245 43 L237 43 L236 44 L231 44 L230 45 L221 46 L217 48 L214 48 L213 49 L205 51 L192 57 L190 57 L177 64 L175 64 L173 66 L160 72 L158 74 L145 81 L121 97 L111 106 L110 106 L100 117 L96 124 L96 127 L95 128 L95 135 L97 139 L100 142 L105 144 L112 144 L113 143 L118 142 L139 131 L179 104 L201 92 L203 92 L208 89 L210 89 L214 87 L217 87 L222 85 L226 85 L227 84 L245 84 L246 85 L250 85 L251 86 L259 88 L269 94 L276 101 L280 107 L284 116 L284 119 L285 120 L285 138 L284 139 L284 142 L278 157 L269 170 L261 178 L261 179 L247 192 L229 205 L226 206 L221 210 L213 214 L208 218 L205 219 L193 227 L181 233 L179 235 L165 242 L163 242 L158 245 L156 245 L148 249 L143 250 L140 252 L138 252 L125 257 L122 257 L118 259 L111 260 L110 261 L100 262 L99 263 L91 263 L90 264 L73 264 L72 263 L58 262 L57 261 L54 261 L53 260 L48 259 L35 253 L23 244 L19 240 L11 229 L6 219 L6 217 L3 210 L3 207 L2 206 L2 202 L1 201 L1 195 L0 194 L0 175 L1 174 L1 167 L2 166 L2 162 L3 161 L3 157 L4 156 L5 149 L6 148 L8 140 L10 137 L10 135 L14 128 L14 126 L16 124 L23 110 L37 90 L48 78 L48 77 L64 61 L65 61 L79 48 L80 48 L84 44 L85 44 L89 40 L105 28 L123 16 L126 15 L128 13 L138 8 L140 6 L147 3 Z', n = 0;
  function svg(id){
    return '<svg class="lg-svg" viewBox="-12 -12 424 395" aria-hidden="true" focusable="false">'
      + '<defs><linearGradient id="lgG' + id + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9BE86B"/><stop offset=".5" stop-color="#6EBE49"/><stop offset="1" stop-color="#2F8F2A"/></linearGradient>'
      + '<linearGradient id="lgS' + id + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
      + '<clipPath id="lgC' + id + '"><path d="' + D + '"/></clipPath></defs>'
      + '<circle class="lg-ring" cx="200" cy="185" r="150"/>'
      + '<path class="lg-fill" d="' + D + '" fill="url(#lgG' + id + ')"/>'
      + '<g clip-path="url(#lgC' + id + ')"><rect class="lg-shine" x="-160" y="-40" width="110" height="460" fill="url(#lgS' + id + ')"/></g>'
      + '<path class="lg-line" d="' + D + '" pathLength="1"/>'
      + '<path class="lg-comet" d="' + D + '" pathLength="1"/>'
      + '</svg>';
  }
  function play(el){ el.classList.remove('lg-play'); void el.offsetWidth; el.classList.add('lg-play'); }
  function init(){
    var els = document.querySelectorAll('.logo.lab');
    for (var i = 0; i < els.length; i++){
      var el = els[i]; if (el.querySelector('.lg-svg')) continue;
      el.insertAdjacentHTML('afterbegin', svg(++n)); el.classList.add('lg-anim');
      (function(e){ setTimeout(function(){ play(e); }, 60); var last = 0; e.addEventListener('mouseenter', function(){ var t = Date.now(); if (t - last > 2600){ last = t; play(e); } }); })(el);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
