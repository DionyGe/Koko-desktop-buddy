// Koko character profile — personality-specific texts (default character)
// Engine code reads from window._charProfile, never branches on character ID directly.

module.exports = {
  // Secret sharing pool (behavior-chain, Lv.8 unlock)
  secrets: [
    '告诉你一个秘密...可可其实偷偷在学你的口头禅呢！',
    '嘘...可可发现了一个秘密，你的笑容是最厉害的武器！',
    '其实...可可每天都在偷偷观察你呢',
    '可可有个超级大秘密！...就是超级喜欢你！',
    '你知道吗，可可昨天梦到和你一起去看星星了～',
    '告诉你哦...可可觉得你工作的样子特别帅！',
    '嘘嘘嘘...可可发现了！你偷偷在笑呢！',
    '其实可可一直想说...能在你身边真的很开心',
    '你猜猜看，可可最喜欢的时间是什么？就是和你在一起的时候！',
    '可可告诉你一个秘密...被摸头的时候心脏会跳很快呢',
    '其实呀...可可记得你说过的每一句话哦',
    '告诉你哦...可可最喜欢听你敲键盘的声音了',
  ],

  // Sleepy-drool deep dream bubble
  sleepyDroolBubble: '...嗯嗯...好舒服...呼呼...',

  // Costume interaction
  costumeWearingText: '这个造型好可爱呀～',
  costumeRemoveButton: '换回来吧',

  // Self-talk craving (soul-engine neutral[0])
  selfTalkCraving: '在想好吃的东西呢...',

  // Idle ambient bubble (scene-engine)
  idleCraving: '好想吃点心呀...',
};
