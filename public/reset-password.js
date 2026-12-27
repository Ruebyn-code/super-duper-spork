/* Forgotten password: without a link this page asks for an email address; with the emailed link it sets a new password.
   The token stays in memory and is removed from the address bar straight away. */
(()=>{
 const $=id=>document.getElementById(id),request=$('reset-request'),form=$('reset-form'),status=$('reset-message'),heading=$('reset-heading'),description=$('reset-description');
 let token=new URLSearchParams(location.hash.slice(1)).get('token')||'';
 if(location.hash)history.replaceState(null,'',location.pathname+location.search);
 async function api(action,body){let response,result;try{response=await fetch('/api/password-reset/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),referrerPolicy:'no-referrer'});result=await response.json();}catch{throw Error('Check your connection and try again.');}if(!response.ok)throw Error(result.error||'Unable to reset your password.');return result;}
 function ask(){heading.textContent='Forgotten your password?';description.textContent='Enter the email you sign in with and we’ll send you a link to choose a new one.';form.hidden=true;request.hidden=false;request.elements.email.focus();}
 request.onsubmit=async event=>{
  event.preventDefault();const button=request.querySelector('button[type=submit]');button.disabled=true;status.textContent='Sending…';
  try{const result=await api('request',{email:request.elements.email.value});request.hidden=true;heading.textContent='Check your email';description.textContent=result.message;status.textContent='No email after a few minutes? Your account may not have an email address saved. Ask your manager to set a new password for you in Users.';$('reset-sign-in').focus();}
  catch(error){status.textContent=error.message;}finally{button.disabled=false;}
 };
 form.onsubmit=async event=>{
  event.preventDefault();const button=form.querySelector('button[type=submit]');button.disabled=true;status.textContent='Saving your new password…';
  try{await api('complete',{token,...Object.fromEntries(new FormData(form))});token='';form.reset();form.hidden=true;heading.textContent='Password changed';description.textContent='You’ve been signed out everywhere. Sign in with your new password.';status.textContent='';$('reset-sign-in').textContent='Sign in to OpStack';$('reset-sign-in').focus();}
  catch(error){status.textContent=error.message;}finally{button.disabled=false;}
 };
 (async()=>{
  if(!token)return ask();
  try{const details=await api('inspect',{token});$('reset-email').value=details.email;heading.textContent='Choose a new password';description.textContent='Hi '+details.username+'. Choose a new password for your account.';form.hidden=false;form.elements.password.focus();}
  catch(error){token='';ask();status.textContent=error.message;}
 })();
})();
