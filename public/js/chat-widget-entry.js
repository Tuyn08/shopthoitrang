import { mountChatWidget } from './chat-widget.mjs';

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => mountChatWidget());
} else {
  mountChatWidget();
}
