import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import SignIn from './SignIn.svelte'

if (isSecureContext) mount(App, { target: document.body })
else mount(SignIn, { target: document.body })
